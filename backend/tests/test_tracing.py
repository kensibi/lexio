import re
import uuid

import pytest

from app import tracing
from app.tracing import (
    current_request_id,
    current_trace,
    normalize_request_id,
    set_actor,
    set_error_code,
    start_trace,
)

UUID4_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")


@pytest.fixture(autouse=True)
def _clear_trace():
    tracing._current.set(None)
    yield
    tracing._current.set(None)


def test_normalize_keeps_valid_id():
    assert normalize_request_id("abc-123_X") == "abc-123_X"


@pytest.mark.parametrize(
    "bad",
    ["a\nb", "a b", "x" * 65, "", None, "a;b", "é"],
)
def test_normalize_replaces_invalid_id_with_uuid4(bad):
    result = normalize_request_id(bad)
    assert UUID4_RE.match(result)
    assert result != bad


def test_normalize_accepts_64_chars():
    assert normalize_request_id("x" * 64) == "x" * 64


def test_set_actor_without_trace_is_noop():
    set_actor(org_id="o", actor_type="user", actor_id="u")
    set_error_code("whatever")
    assert current_trace() is None
    assert current_request_id() is None


def test_set_actor_updates_current_trace():
    start_trace("r1")
    set_actor(
        org_id="o",
        actor_type="api_key",
        actor_id="k",
        api_key_id="k",
        key_prefix="lx_abcdef012345_",
    )
    state = current_trace()
    assert state.request_id == "r1"
    assert state.org_id == "o"
    assert state.actor_type == "api_key"
    assert state.actor_id == "k"
    assert state.api_key_id == "k"
    assert state.key_prefix == "lx_abcdef012345_"
    assert current_request_id() == "r1"


def test_set_error_code_updates_current_trace():
    start_trace("r2")
    set_error_code("invalid_api_key")
    assert current_trace().error_code == "invalid_api_key"


def test_start_trace_returns_new_state_each_time():
    a = start_trace("a")
    b = start_trace("b")
    assert a is not b
    assert current_trace() is b
