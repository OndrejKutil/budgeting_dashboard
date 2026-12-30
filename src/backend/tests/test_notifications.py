"""
Unit tests for the "inference model retired" ntfy alert.

Two things matter: only a genuinely retired/unknown model triggers it (a rate limit or a bad
request must not page anyone), and a retired model pings once per cooldown rather than on every
failing upload.
"""

import os
import sys
from typing import Any

import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.helper import notifications  # noqa: E402
from backend.helper.llm_client import LLMProviderError, is_model_unavailable  # noqa: E402


def _err(status, code=None, message="boom"):
    body = {"error": {"message": message, "type": "invalid_request_error", "code": code}}
    return LLMProviderError(message, status_code=status, body=body)


@pytest.mark.parametrize(
    "error",
    [
        _err(400, "model_decommissioned", "The model `x` has been decommissioned and is no longer supported."),
        _err(404, "model_not_found", "The model `x` does not exist or you do not have access to it."),
        _err(400, None, "The model `x` has been decommissioned."),
    ],
)
def test_retired_model_errors_are_detected(error):
    assert is_model_unavailable(error)


@pytest.mark.parametrize(
    "error",
    [
        _err(429, "rate_limit_exceeded", "Rate limit reached for model `x`"),
        _err(400, "json_validate_failed", "Failed to generate JSON"),
        _err(500, None, "Internal error"),
        LLMProviderError("no body", status_code=404, body=None),
    ],
)
def test_other_errors_are_not_detected(error):
    assert not is_model_unavailable(error)


@pytest.fixture
def sent(monkeypatch):
    calls: list[tuple[tuple, dict]] = []

    def fake_send(*args, **kwargs) -> bool:
        calls.append((args, kwargs))
        return True

    notifications.reset_model_alert_cooldown()
    monkeypatch.setattr(notifications, "send_ntfy", fake_send)
    yield calls
    notifications.reset_model_alert_cooldown()


def test_alert_is_sent_once_per_cooldown(sent):
    assert notifications.alert_model_unavailable("model-a", "model_decommissioned", now=1000.0)
    assert not notifications.alert_model_unavailable("model-a", "model_decommissioned", now=1001.0)
    assert len(sent) == 1
    assert "model-a" in sent[0][0][1]


def test_alert_fires_again_after_cooldown(sent):
    notifications.alert_model_unavailable("model-a", "x", now=0.0)
    notifications.alert_model_unavailable("model-a", "x", now=notifications.MODEL_ALERT_COOLDOWN_SECONDS + 1)
    assert len(sent) == 2


def test_each_model_has_its_own_cooldown(sent):
    notifications.alert_model_unavailable("model-a", "x", now=0.0)
    notifications.alert_model_unavailable("model-b", "x", now=1.0)
    assert len(sent) == 2


def test_send_ntfy_is_disabled_without_topic():
    assert notifications.send_ntfy("t", "m", topic_url="") is False


def test_send_ntfy_posts_to_topic(monkeypatch):
    captured: dict[str, Any] = {}

    class _Resp:
        def raise_for_status(self):
            return None

    def fake_post(url, content, headers, timeout):
        captured.update(url=url, content=content, headers=headers)
        return _Resp()

    monkeypatch.setattr(notifications.httpx, "post", fake_post)
    assert notifications.send_ntfy("Title", "Body", topic_url="https://ntfy.sh/t", token="tok", tags=["warning"])
    assert captured["url"] == "https://ntfy.sh/t"
    assert captured["content"] == b"Body"
    assert captured["headers"]["Authorization"] == "Bearer tok"
    assert captured["headers"]["Tags"] == "warning"
    assert "Click" not in captured["headers"]


def test_send_ntfy_sets_click_header(monkeypatch):
    captured: dict[str, Any] = {}

    class _Resp:
        def raise_for_status(self):
            return None

    def fake_post(url, content, headers, timeout):
        captured.update(headers=headers)
        return _Resp()

    monkeypatch.setattr(notifications.httpx, "post", fake_post)
    assert notifications.send_ntfy("T", "B", topic_url="https://ntfy.sh/t", click="https://logs.example/x")
    assert captured["headers"]["Click"] == "https://logs.example/x"


def test_send_ntfy_never_raises(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("network down")

    monkeypatch.setattr(notifications.httpx, "post", boom)
    assert notifications.send_ntfy("t", "m", topic_url="https://ntfy.sh/t") is False


# ================================================================================================
#                                   Server / client error alerts
# ================================================================================================

@pytest.fixture
def error_sent(monkeypatch):
    calls: list[tuple[tuple, dict]] = []

    def fake_send(*args, **kwargs) -> bool:
        calls.append((args, kwargs))
        return True

    notifications.reset_error_alert_cooldown()
    monkeypatch.setattr(notifications, "send_ntfy", fake_send)
    yield calls
    notifications.reset_error_alert_cooldown()


def test_server_alert_message_format(error_sent):
    assert notifications.alert_server_error("PUT", "/transactions/", KeyError("amount"), "a1b2c3d4e5f6", now=0.0)
    title, message = error_sent[0][0]
    assert title == "Budgeting dashboard: server error"
    assert message == "500 on PUT /transactions/: KeyError (ref a1b2c3d4e5f6)"


def test_server_alert_leaves_the_exception_text_out(error_sent):
    exc = ValueError("Key (category_name)=(Therapy) already exists")
    notifications.alert_server_error("GET", "/x", exc, "id", now=0.0)
    assert error_sent[0][0][1] == "500 on GET /x: ValueError (ref id)"


def test_client_alert_sends_only_the_kind_of_error(error_sent):
    notifications.alert_client_error("TypeError: cannot read 'Therapy'", "/a", now=0.0)
    notifications.alert_client_error("Therapy: 500 CZK", "/a", now=0.0)
    assert [call[0][1] for call in error_sent] == [
        "TypeError on /a. Details are in the server log.",
        "Error on /a. Details are in the server log.",
    ]


def test_server_alert_cooldown_is_per_method_route_and_type(error_sent):
    assert notifications.alert_server_error("GET", "/a", KeyError("k"), "1", now=0.0)
    assert not notifications.alert_server_error("GET", "/a", KeyError("other text"), "2", now=1.0)
    assert notifications.alert_server_error("POST", "/a", KeyError("k"), "3", now=1.0)
    assert notifications.alert_server_error("GET", "/b", KeyError("k"), "4", now=1.0)
    assert notifications.alert_server_error("GET", "/a", ValueError("k"), "5", now=1.0)
    assert notifications.alert_server_error(
        "GET", "/a", KeyError("k"), "6", now=notifications.ERROR_ALERT_COOLDOWN_SECONDS + 1
    )
    assert len(error_sent) == 5


def test_server_alert_passes_click_link(error_sent, monkeypatch):
    monkeypatch.setattr(notifications, "ERROR_ALERT_LINK", "https://render.example/logs")
    notifications.alert_server_error("GET", "/a", KeyError("k"), "1", now=0.0)
    assert error_sent[0][1]["click"] == "https://render.example/logs"


def test_client_alert_dedupes_on_message(error_sent):
    assert notifications.alert_client_error("Boom", "/dashboard", now=0.0)
    assert not notifications.alert_client_error("Boom", "/other", now=1.0)
    assert notifications.alert_client_error("Different", "/dashboard", now=1.0)
    assert notifications.alert_client_error("Boom", None, now=notifications.ERROR_ALERT_COOLDOWN_SECONDS + 1)
    assert len(error_sent) == 3
    assert error_sent[0][0][1] == "Error on /dashboard. Details are in the server log."


def test_client_alert_tracking_is_bounded(error_sent):
    for i in range(notifications._MAX_TRACKED_ALERT_KEYS + 50):
        notifications.alert_client_error(f"m{i}", None, now=0.0)
    assert len(notifications._last_error_alert_at) <= notifications._MAX_TRACKED_ALERT_KEYS
