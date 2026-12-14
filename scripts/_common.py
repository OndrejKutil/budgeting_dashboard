"""
Shared helpers for the scheduled jobs in this folder.

Each job is a run-once script: systemd timers on the Raspberry Pi decide *when* it runs
(see scripts/pi/jobs.conf and docs/scripts/README.md). Config and secrets come from
environment variables, which on the Pi are loaded from ~/budget/.env -- never hard-code them,
this repo is public.

A job must exit non-zero on failure so `bd status` shows it as failed; `post()` does that.
It also pushes an ntfy alert (when NTFY_TOPIC_URL is set) so a dead job is noticed without
having to run `bd status`.
"""

import logging
import os
import sys
from typing import Any

import requests

logging.basicConfig(
    level=logging.INFO,
    # No timestamp: journald adds its own. Run locally, the bare lines are fine too.
    format="%(levelname)s %(message)s",
    stream=sys.stdout,
)
logger = logging.getLogger("job")


def notify_failure(reason: str) -> None:
    """
    Push a failure alert to ntfy. Never raises or hangs: the job is already failing, and a broken
    alert must not mask the real error or change the exit code.

    Skipped silently when NTFY_TOPIC_URL is unset (it is optional, unlike the job's own config),
    so this deliberately reads os.environ rather than going through env().
    """
    url = os.environ.get("NTFY_TOPIC_URL", "").strip()
    if not url:
        return
    try:
        job = os.path.basename(sys.argv[0]) or "job"
        # Header values must be latin-1 (the reason can echo a response body).
        headers = {
            "Title": f"Budgeting job failed: {job}".encode("latin-1", "replace").decode("latin-1"),
            "Priority": "high",
            "Tags": "warning",
        }
        token = os.environ.get("NTFY_TOKEN", "").strip()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        # One short line: the full detail is already in journald.
        text = " ".join(reason.split())[:300]
        requests.post(url, data=text.encode("utf-8"), headers=headers, timeout=5)
    except Exception as e:  # noqa: BLE001 -- best-effort by design, see docstring
        logger.error(f"Failure alert not sent: {type(e).__name__}")


def env(name: str) -> str:
    """Return a required environment variable, or exit with a clear message."""
    value = os.environ.get(name, "").strip()
    if not value:
        logger.error(f"Missing environment variable {name} (on the Pi: add it with `bd env`)")
        notify_failure(f"Missing environment variable {name}")
        sys.exit(2)
    return value


def post(url: str, *, headers: dict[str, str], timeout: int, json: Any = None) -> Any:
    """POST and return the JSON body. Logs the error and exits with 1 on any failure."""
    try:
        resp = requests.post(url, headers=headers, json=json, timeout=timeout)
        resp.raise_for_status()
        return resp.json() if resp.content else None
    except requests.HTTPError as e:
        logger.error(f"HTTP {e.response.status_code}: {e.response.text}")
        # Status only in the push: the response body can be large or echo request data.
        reason = f"HTTP {e.response.status_code} from {url}"
    except (requests.RequestException, ValueError) as e:  # ValueError: body wasn't JSON
        logger.error(f"Request failed: {e}")
        reason = f"Request failed: {type(e).__name__}"
    notify_failure(reason)
    sys.exit(1)
