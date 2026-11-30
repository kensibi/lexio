"""request_id propagation: audit events, queue envelope, queue consumer, job rows."""
from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import app.queue as q
from app import tracing
from app.jobs import dispatch
from app.models.auth import UserContext
from app.services.audit import record_audit_event
from app.tracing import current_request_id, start_trace

CTX = UserContext(
    user_id="00000000-0000-0000-0000-0000000000a1",
    org_id="00000000-0000-0000-0000-0000000000b1",
    role="admin",
    jwt_token="tok",
)


@pytest.fixture(autouse=True)
def _clear_trace():
    tracing._current.set(None)
    yield
    tracing._current.set(None)


def _audit_row(mocker):
    client = MagicMock()
    mocker.patch("app.auth.dependencies._service_client", return_value=client)
    return client.schema.return_value.from_.return_value.insert


def test_audit_defaults_request_id_from_trace(mocker):
    insert = _audit_row(mocker)
    start_trace("r9")
    record_audit_event(CTX, "prompt.create", "prompt", "p1")
    assert insert.call_args.args[0]["request_id"] == "r9"


def test_audit_explicit_request_id_wins(mocker):
    insert = _audit_row(mocker)
    start_trace("r9")
    record_audit_event(CTX, "prompt.create", "prompt", "p1", request_id="explicit")
    assert insert.call_args.args[0]["request_id"] == "explicit"


def test_audit_without_trace_has_null_request_id(mocker):
    insert = _audit_row(mocker)
    record_audit_event(CTX, "prompt.create", "prompt", "p1")
    assert insert.call_args.args[0]["request_id"] is None


async def test_enqueue_vercel_includes_request_id_when_traced(monkeypatch):
    monkeypatch.setenv("QUEUE_BACKEND", "vercel")
    start_trace("req-77")
    with patch("vercel.queue.send", AsyncMock(return_value="m1")) as send:
        await q.enqueue("score_outputs", result_id="r1")
    send.assert_awaited_once_with(
        q.TOPIC, {"job": "score_outputs", "payload": {"result_id": "r1"}, "request_id": "req-77"}
    )


async def test_enqueue_vercel_omits_request_id_when_untraced(monkeypatch):
    monkeypatch.setenv("QUEUE_BACKEND", "vercel")
    with patch("vercel.queue.send", AsyncMock(return_value="m1")) as send:
        await q.enqueue("score_outputs", result_id="r1")
    assert "request_id" not in send.await_args.args[1]


def _msg(body, delivery_count=1):
    return SimpleNamespace(
        payload=body, message_id="m1", metadata=SimpleNamespace(delivery_count=delivery_count)
    )


async def test_consumer_passes_envelope_request_id_to_run_job():
    from app import queue_consumer as qc

    with patch.object(qc, "run_job", AsyncMock(return_value=1)) as rj:
        await qc.handle_job(
            _msg({"job": "run_comparison", "payload": {"comparison_id": "c"}, "request_id": "req-5"})
        )
    assert rj.await_args.kwargs["request_id"] == "req-5"


async def test_consumer_tolerates_envelope_without_request_id():
    from app import queue_consumer as qc

    with patch.object(qc, "run_job", AsyncMock(return_value=1)) as rj:
        await qc.handle_job(_msg({"job": "run_comparison", "payload": {"comparison_id": "c"}}))
    assert rj.await_args.kwargs["request_id"] is None


async def test_run_job_records_job_row_on_success(mocker):
    rec = mocker.patch("app.services.request_log.record_request", new=AsyncMock())

    async def fake(ctx, comparison_id):
        assert current_request_id() == "req-1"  # job runs under the originating id
        return "ok"

    with patch.dict(dispatch.JOBS, {"run_comparison": fake}):
        result = await dispatch.run_job("run_comparison", {"comparison_id": "c"}, request_id="req-1")
    assert result == "ok"
    state = rec.await_args.args[0]
    assert (state.request_id, state.method, state.route, state.status) == (
        "req-1", "JOB", "job:run_comparison", 200,
    )
    assert state.latency_ms is not None


async def test_run_job_records_500_row_and_reraises_on_failure(mocker):
    rec = mocker.patch("app.services.request_log.record_request", new=AsyncMock())

    async def boom(ctx, comparison_id):
        raise ConnectionError("transient")

    with patch.dict(dispatch.JOBS, {"run_comparison": boom}):
        with pytest.raises(ConnectionError):
            await dispatch.run_job("run_comparison", {"comparison_id": "c"}, request_id="req-2")
    state = rec.await_args.args[0]
    assert (state.route, state.status) == ("job:run_comparison", 500)


async def test_run_job_without_request_id_records_nothing(mocker):
    rec = mocker.patch("app.services.request_log.record_request", new=AsyncMock())

    async def fake(ctx, comparison_id):
        return "ok"

    with patch.dict(dispatch.JOBS, {"run_comparison": fake}):
        assert await dispatch.run_job("run_comparison", {"comparison_id": "c"}) == "ok"
    rec.assert_not_awaited()


async def test_enqueue_vercel_includes_org_id_when_known(monkeypatch):
    monkeypatch.setenv("QUEUE_BACKEND", "vercel")
    start_trace("req-88")
    tracing.set_actor(org_id="org-1", actor_type="api_key", actor_id="k1", api_key_id="k1")
    with patch("vercel.queue.send", AsyncMock(return_value="m1")) as send:
        await q.enqueue("score_outputs", result_id="r1")
    assert send.await_args.args[1]["org_id"] == "org-1"


async def test_consumer_passes_envelope_org_id_to_run_job():
    from app import queue_consumer as qc

    with patch.object(qc, "run_job", AsyncMock(return_value=1)) as rj:
        await qc.handle_job(
            _msg({"job": "run_comparison", "payload": {"comparison_id": "c"},
                  "request_id": "req-5", "org_id": "org-1"})
        )
    assert rj.await_args.kwargs["org_id"] == "org-1"


async def test_job_row_carries_org_id_so_trace_endpoint_can_return_it(mocker):
    """Job rows with a NULL org would be filtered out by GET /sdk/trace/{id}."""
    rec = mocker.patch("app.services.request_log.record_request", new=AsyncMock())

    async def fake(ctx, comparison_id):
        return "ok"

    with patch.dict(dispatch.JOBS, {"run_comparison": fake}):
        await dispatch.run_job(
            "run_comparison", {"comparison_id": "c"}, request_id="req-3", org_id="org-1"
        )
    state = rec.await_args.args[0]
    assert state.org_id == "org-1"
    assert state.actor_type is None  # a job is not a user or key


async def test_run_job_invalid_request_id_is_replaced(mocker):
    mocker.patch("app.services.request_log.record_request", new=AsyncMock())
    seen = {}

    async def fake(ctx, comparison_id):
        seen["rid"] = current_request_id()

    with patch.dict(dispatch.JOBS, {"run_comparison": fake}):
        await dispatch.run_job("run_comparison", {"comparison_id": "c"}, request_id="bad id\n")
    assert seen["rid"] != "bad id\n" and len(seen["rid"]) == 36
