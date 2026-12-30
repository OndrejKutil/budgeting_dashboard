"""
Operational push notifications via ntfy (https://ntfy.sh).

Only for things the operator has to act on that would otherwise go unnoticed until a user hits
them -- e.g. the inference provider retiring a configured model, or an unhandled 500 / frontend
crash that nobody reported. Disabled when NTFY_TOPIC_URL is
empty. Sending is best-effort: it never raises, because a failed alert must not turn into a failed
user request on top of whatever went wrong in the first place.
"""

from __future__ import annotations

import logging
import re
import threading
import time

import httpx

from .environment import ERROR_ALERT_LINK, NTFY_TOKEN, NTFY_TOPIC_URL

logger = logging.getLogger(__name__)

NTFY_TIMEOUT_SECONDS = 5.0

# A retired model fails every single request until someone redeploys, so without a cooldown each
# screenshot upload would buzz the phone again. One ping per model per window is enough to act on.
MODEL_ALERT_COOLDOWN_SECONDS = 6 * 60 * 60

# Error alerts are per-failure-kind rather than per-model, and a bug on a hot endpoint would
# otherwise fire on every request. Ten minutes keeps a persistent failure visible without a buzz storm.
ERROR_ALERT_COOLDOWN_SECONDS = 10 * 60
# The client-error key is attacker/user-controlled text, so cap how many keys are remembered.
_MAX_TRACKED_ALERT_KEYS = 500

_last_model_alert_at: dict[str, float] = {}
_last_error_alert_at: dict[tuple[str, ...], float] = {}
_alert_lock = threading.Lock()


def send_ntfy(
    title: str,
    message: str,
    *,
    priority: str = "high",
    tags: list[str] | None = None,
    topic_url: str | None = None,
    token: str | None = None,
    click: str | None = None,
) -> bool:
    """
    POST one notification to the configured ntfy topic. Returns whether it was delivered.

    `topic_url`/`token` default to the env config; they're parameters so tests don't have to
    patch module globals. `click` is the URL opened when the notification is tapped.
    """
    url = NTFY_TOPIC_URL if topic_url is None else topic_url
    auth_token = NTFY_TOKEN if token is None else token
    if not url:
        return False

    # ntfy reads metadata from headers; header values must be latin-1, so anything outside it
    # (a model id never is, but a title might be) is replaced rather than crashing the request.
    headers = {
        "Title": title.encode("latin-1", "replace").decode("latin-1"),
        "Priority": priority,
    }
    if tags:
        headers["Tags"] = ",".join(tags)
    if click:
        headers["Click"] = click
    if auth_token:
        headers["Authorization"] = f"Bearer {auth_token}"

    try:
        response = httpx.post(url, content=message.encode("utf-8"), headers=headers, timeout=NTFY_TIMEOUT_SECONDS)
        response.raise_for_status()
        return True
    except Exception as e:  # noqa: BLE001 -- best-effort by design, see module docstring
        logger.error(f"ntfy notification failed: {type(e).__name__}")
        logger.info(f"ntfy notification failed with error: {e}")
        return False


def alert_model_unavailable(model: str, reason: str, *, now: float | None = None) -> bool:
    """
    Tell the operator that the provider no longer serves `model`, at most once per cooldown.

    Returns whether a notification was sent (False when suppressed by the cooldown, when ntfy
    is disabled, or when sending failed).
    """
    current = time.monotonic() if now is None else now
    with _alert_lock:
        last = _last_model_alert_at.get(model)
        if last is not None and current - last < MODEL_ALERT_COOLDOWN_SECONDS:
            return False
        # Claimed before sending so two concurrent failing requests don't both ping.
        _last_model_alert_at[model] = current

    return send_ntfy(
        "Budgeting dashboard: AI model retired",
        (
            f"The inference provider rejected model '{model}' ({reason}). "
            "Screenshot import is down until INFERENCE_MODEL / REASONING_MODEL is updated "
            "to a model the provider still serves and the backend is redeployed."
        ),
        priority="high",
        tags=["warning", "robot"],
    )


def reset_model_alert_cooldown() -> None:
    """Forget all cooldowns. For tests."""
    with _alert_lock:
        _last_model_alert_at.clear()


def _error_name(message: str) -> str:
    """
    The kind of a frontend error ("TypeError"), without its text.

    Error text can quote what a user typed or stored, and ntfy.sh is outside our data
    agreements, so only the kind leaves the server. The full message is in the server log.
    """
    name = message.split(":", 1)[0].strip()
    return name if re.fullmatch(r"[A-Za-z]{0,40}(Error|Exception)", name) else "Error"


def _claim_error_alert(key: tuple[str, ...], now: float | None) -> bool:
    """Atomically take the cooldown slot for `key`. False when an alert for it went out recently."""
    current = time.monotonic() if now is None else now
    with _alert_lock:
        last = _last_error_alert_at.get(key)
        if last is not None and current - last < ERROR_ALERT_COOLDOWN_SECONDS:
            return False
        if len(_last_error_alert_at) >= _MAX_TRACKED_ALERT_KEYS:
            # Drop expired entries first; if everything is still fresh (a flood of distinct
            # messages) start over rather than grow without bound.
            for stale in [k for k, t in _last_error_alert_at.items() if current - t >= ERROR_ALERT_COOLDOWN_SECONDS]:
                del _last_error_alert_at[stale]
            if len(_last_error_alert_at) >= _MAX_TRACKED_ALERT_KEYS:
                _last_error_alert_at.clear()
        # Claimed before sending so two concurrent failures don't both ping.
        _last_error_alert_at[key] = current
        return True


def alert_server_error(
    method: str, route: str, exc: BaseException, error_id: str, *, now: float | None = None
) -> bool:
    """
    Push a short "500 on <route>" alert, at most once per (method, route, exception type) per cooldown.

    `route` should be the route template (`/transactions/{id}`) so ids don't defeat the cooldown.
    Deliberately carries no request body, query string, header or exception text, any of which
    can hold user data: the reference finds the details in the server log. Returns whether a
    notification was sent.
    """
    if not _claim_error_alert(("server", method, route, type(exc).__name__), now):
        return False

    reason = type(exc).__name__
    return send_ntfy(
        "Budgeting dashboard: server error",
        f"500 on {method} {route}: {reason} (ref {error_id})",
        priority="high",
        tags=["rotating_light"],
        click=ERROR_ALERT_LINK or None,
    )


def alert_client_error(message: str, page: str | None, *, now: float | None = None) -> bool:
    """
    Push a one-line frontend crash alert, deduplicated on the message for one cooldown.

    Returns whether a notification was sent.
    """
    if not _claim_error_alert(("client", message), now):
        return False

    where = f" on {page}" if page else ""
    return send_ntfy(
        "Budgeting dashboard: frontend crash",
        f"{_error_name(message)}{where}. Details are in the server log.",
        priority="default",
        tags=["bug"],
        click=ERROR_ALERT_LINK or None,
    )


def reset_error_alert_cooldown() -> None:
    """Forget all server/client error cooldowns. For tests."""
    with _alert_lock:
        _last_error_alert_at.clear()
