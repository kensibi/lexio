"""Tests for the queue abstraction, internal job routes, ctx shim, consumer and idempotency."""
from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

import app.queue as q
from app.jobs import dispatch
from app.main import app as fastapi_app


# ---------------------------------------------------------------- enqueue backends
async def test_default_backend_is_arq_and_unchanged(monkeypatch):
    monkeypatch.delenv("QUEUE_BACKEND", raising=False)
    pool = MagicMock()
    pool.enqueue_job = AsyncMock()
    pool.aclose = AsyncMock()
    with patch("app.queue.create_pool", AsyncMock(return_value=pool)) as cp:
        await q.enqueue("run_comparison", comparison_id="c1")
    cp.assert_awaited_once()
    pool.enqueue_job.assert_awaited_once_with("run_comparison", comparison_id="c1")
    pool.aclose.assert_awaited_once()


async def test_vercel_backend_publishes_to_topic(monkeypatch):
    monkeypatch.setenv("QUEUE_BACKEND", "vercel")
    with patch("vercel.queue.send", AsyncMock(return_value="m1")) as send, \
         patch("app.queue.create_pool", AsyncMock()) as cp:
        await q.enqueue("score_outputs", result_id="r1", comparison_id="c1")
    send.assert_awaited_once_with(
        q.TOPIC, {"job": "score_outputs", "payload": {"result_id": "r1", "comparison_id": "c1"}}
    )
    cp.assert_not_awaited()


async def test_inline_backend_runs_job(monkeypatch):
    monkeypatch.setenv("QUEUE_BACKEND", "inline")
    fake = AsyncMock(return_value={"ok": 1})
    with patch.dict(dispatch.JOBS, {"run_comparison": fake}):
        await q.enqueue("run_comparison", comparison_id="c1")
    fake.assert_awaited_once()
    assert fake.await_args.kwargs == {"comparison_id": "c1"}


async def test_invalid_backend_raises(monkeypatch):
    monkeypatch.setenv("QUEUE_BACKEND", "bogus")
    with pytest.raises(RuntimeError):
        await q.enqueue("x")


# ---------------------------------------------------------------- ctx shim / dispatch
async def test_shim_enqueue_job_delegates(monkeypatch):
    with patch("app.queue.enqueue", AsyncMock()) as enq:
        await q.QueueRedisShim().enqueue_job("score_outputs", result_id="r", comparison_id="c")
    enq.assert_awaited_once_with("score_outputs", result_id="r", comparison_id="c")


def test_shim_delegates_to_client_and_empty_raises():
    assert q.QueueRedisShim(SimpleNamespace(x=5)).x == 5
    with pytest.raises(AttributeError):
        q.QueueRedisShim().x


async def test_run_job_passes_shim_ctx():
    seen = {}

    async def real(ctx, comparison_id):
        seen["ctx"] = ctx
        return "ok"

    with patch.dict(dispatch.JOBS, {"run_comparison": real}):
        assert await dispatch.run_job("run_comparison", {"comparison_id": "c"}) == "ok"
    assert isinstance(seen["ctx"]["redis"], q.QueueRedisShim)


async def test_run_job_unknown_and_invalid():
    with pytest.raises(dispatch.UnknownJob):
        await dispatch.run_job("rm_rf")
    with pytest.raises(dispatch.InvalidPayload):
        await dispatch.run_job("score_outputs", {"bogus": 1})


async def test_redis_jobs_skipped_when_redis_disabled(monkeypatch):
    monkeypatch.setattr(dispatch, "get_settings", lambda: SimpleNamespace(REDIS_URL="none"))
    assert (await dispatch.run_job("refresh_model_configs"))["skipped"] is True


# ---------------------------------------------------------------- internal routes
@pytest.fixture
def client():
    with TestClient(fastapi_app, raise_server_exceptions=False) as c:
        yield c


@pytest.fixture
def secret(monkeypatch):
    monkeypatch.setenv("INTERNAL_JOB_SECRET", "s3cret")
    monkeypatch.delenv("CRON_SECRET", raising=False)
    return "s3cret"


def test_internal_fails_closed_when_no_secret(client, monkeypatch):
    monkeypatch.delenv("INTERNAL_JOB_SECRET", raising=False)
    monkeypatch.delenv("CRON_SECRET", raising=False)
    r = client.get("/internal/cron/send_notification", headers={"Authorization": "Bearer "})
    assert r.status_code == 503
    assert client.post("/internal/jobs/run_comparison").status_code == 503


def test_internal_auth_codes(client, secret):
    assert client.get("/internal/cron/send_notification").status_code == 401
    assert client.get("/internal/cron/send_notification", headers={"Authorization": "Basic x"}).status_code == 401
    assert client.get("/internal/cron/send_notification", headers={"Authorization": "Bearer nope"}).status_code == 403


def test_cron_secret_accepted(client, monkeypatch):
    monkeypatch.delenv("INTERNAL_JOB_SECRET", raising=False)
    monkeypatch.setenv("CRON_SECRET", "cron")
    async def fake(ctx): return {"processed": 0}

    with patch.dict(dispatch.JOBS, {"send_notification": fake}):
        r = client.get("/internal/cron/send_notification", headers={"Authorization": "Bearer cron"})
    assert r.status_code == 200
    assert r.json() == {"job": "send_notification", "result": {"processed": 0}}


def test_cron_allowlist_and_unknown_job(client, secret):
    h = {"Authorization": f"Bearer {secret}"}
    assert client.get("/internal/cron/run_comparison", headers=h).status_code == 404
    assert client.post("/internal/jobs/nope", headers=h, json={}).status_code == 404


def test_job_invalid_payload_422(client, secret):
    h = {"Authorization": f"Bearer {secret}"}
    assert client.post("/internal/jobs/score_outputs", headers=h, json={"x": 1}).status_code == 422
    assert client.post("/internal/jobs/score_outputs", headers=h, json=[1]).status_code == 422


def test_job_success_and_transient_failure(client, secret):
    h = {"Authorization": f"Bearer {secret}"}

    async def ok(ctx, comparison_id): return {"id": comparison_id}

    async def boom(ctx, comparison_id): raise ConnectionError("db down")

    with patch.dict(dispatch.JOBS, {"run_comparison": ok}):
        r = client.post("/internal/jobs/run_comparison", headers=h, json={"comparison_id": "c1"})
    assert r.status_code == 200 and r.json()["result"] == {"id": "c1"}
    with patch.dict(dispatch.JOBS, {"run_comparison": boom}):
        r = client.post("/internal/jobs/run_comparison", headers=h, json={"comparison_id": "c1"})
    assert r.status_code == 500


def test_enqueue_route_auth_fail_closed(client, monkeypatch):
    monkeypatch.delenv("INTERNAL_JOB_SECRET", raising=False)
    monkeypatch.delenv("CRON_SECRET", raising=False)
    assert client.post("/internal/enqueue/run_comparison").status_code == 503
    monkeypatch.setenv("INTERNAL_JOB_SECRET", "s3cret")
    assert client.post("/internal/enqueue/run_comparison").status_code == 401
    r = client.post("/internal/enqueue/run_comparison", headers={"Authorization": "Bearer nope"})
    assert r.status_code == 403


def test_enqueue_route_unknown_and_bad_body(client, secret):
    h = {"Authorization": f"Bearer {secret}"}
    assert client.post("/internal/enqueue/nope", headers=h, json={}).status_code == 404
    assert client.post("/internal/enqueue/run_comparison", headers=h, json=[1]).status_code == 422


def test_enqueue_route_success(client, secret, monkeypatch):
    import app.routes.internal as internal

    fake = AsyncMock()
    monkeypatch.setattr(internal, "enqueue", fake)
    monkeypatch.setattr(internal, "queue_backend", lambda: "vercel")
    r = client.post("/internal/enqueue/run_comparison", headers={"Authorization": f"Bearer {secret}"},
                    json={"comparison_id": "c1"})
    assert r.status_code == 200
    assert r.json() == {"enqueued": "run_comparison", "backend": "vercel"}
    fake.assert_awaited_once_with("run_comparison", comparison_id="c1")


def test_enqueue_route_failure_502_generic(client, secret, monkeypatch):
    import app.routes.internal as internal

    monkeypatch.setattr(internal, "enqueue", AsyncMock(side_effect=RuntimeError("token abc123")))
    r = client.post("/internal/enqueue/run_comparison", headers={"Authorization": f"Bearer {secret}"}, json={})
    assert r.status_code == 502
    assert r.json() == {"detail": "enqueue failed"}
    assert "abc123" not in r.text


# ---------------------------------------------------------------- queue consumer
def _msg(job, payload, delivery_count=1):
    return SimpleNamespace(
        payload={"job": job, "payload": payload},
        message_id="m1",
        metadata=SimpleNamespace(delivery_count=delivery_count),
    )


async def test_consumer_acks_permanent_errors():
    from app import queue_consumer as qc

    await qc.handle_job(_msg("nope", {}))  # UnknownJob -> returns normally
    await qc.handle_job(_msg("score_outputs", {"bogus": 1}))  # InvalidPayload -> returns


async def test_consumer_retries_transient_then_gives_up():
    from vercel.queue import RetryAfter

    from app import queue_consumer as qc

    with patch.object(qc, "run_job", AsyncMock(side_effect=ConnectionError("x"))):
        with pytest.raises(RetryAfter):
            await qc.handle_job(_msg("run_comparison", {"comparison_id": "c"}, 1))
        await qc.handle_job(_msg("run_comparison", {"comparison_id": "c"}, qc.MAX_DELIVERIES))


async def test_consumer_success():
    from app import queue_consumer as qc

    with patch.object(qc, "run_job", AsyncMock(return_value=1)) as rj:
        await qc.handle_job(_msg("run_comparison", {"comparison_id": "c"}))
    rj.assert_awaited_once_with(
        "run_comparison", {"comparison_id": "c"},
        delivery={"count": 1, "max": qc.MAX_DELIVERIES}, request_id=None, org_id=None,
    )


# ---------------------------------------------------------------- idempotency
def _chain(data_by_table):
    """Supabase-ish mock whose .execute() data depends on the last from_() table."""
    db = MagicMock()
    state = {"table": None}
    calls = {"inserts": [], "updates": []}

    def from_(t):
        state["table"] = t
        return db

    for m in ("schema", "select", "eq", "neq", "in_", "single", "limit", "is_"):
        getattr(db, m).return_value = db
    db.schema.return_value = db
    db.from_.side_effect = from_
    db.insert.side_effect = lambda row: (calls["inserts"].append((state["table"], row)), db)[1]
    db.update.side_effect = lambda row: (calls["updates"].append((state["table"], row)), db)[1]
    db.execute.side_effect = lambda: SimpleNamespace(data=data_by_table.get(state["table"]))
    return db, calls


@pytest.mark.parametrize("status", ["complete", "failed"])
async def test_run_comparison_skips_terminal_status(status):
    from app.jobs import run_comparison as rc

    db, calls = _chain({"comparisons": {"id": "c", "status": status, "model_ids": ["m"], "organisation_id": "o"}})
    with patch.object(rc, "_supabase", return_value=db):
        out = await rc.run_comparison({}, "c")
    assert out == {"comparison_id": "c", "status": status}
    assert calls["updates"] == [] and calls["inserts"] == []


async def test_run_comparison_resumes_without_reinvoking_done_models():
    from app.jobs import run_comparison as rc

    db, calls = _chain({
        "comparisons": {"id": "c", "status": "running", "model_ids": ["m1"], "organisation_id": "o",
                        "raw_prompt_text": "hi", "prompt_version_id": None, "variable_values": {}},
        "comparison_results": [{"model_id": "m1", "error_message": None}],
        "model_configurations": [{"model_id": "m1", "provider": "p"}],
    })
    invoke = AsyncMock()
    with patch.object(rc, "_supabase", return_value=db), patch.object(rc, "_invoke_model", invoke):
        out = await rc.run_comparison({}, "c", result_ids=[])
    invoke.assert_not_awaited()
    assert out["status"] == "complete"
    assert not [i for i in calls["inserts"] if i[0] == "comparison_results"]


# ---------------------------------------------------------------- at-least-once (Vercel delivery)
def _cmp(status="pending", **kw):
    base = {"id": "c", "status": status, "model_ids": ["m1"], "organisation_id": "o",
            "raw_prompt_text": "hi", "prompt_version_id": None, "variable_values": {},
            "eval_criteria": [{"name": "x"}]}
    base.update(kw)
    return base


def _vercel_ctx(count=1, redis=None):
    return {"redis": redis or AsyncMock(), "delivery": {"count": count, "max": 5}}


async def test_duplicate_first_delivery_skipped_when_running():
    from app.jobs import run_comparison as rc

    db, calls = _chain({"comparisons": _cmp("running")})
    invoke = AsyncMock()
    with patch.object(rc, "_supabase", return_value=db), patch.object(rc, "_invoke_model", invoke):
        out = await rc.run_comparison(_vercel_ctx(1), "c")
    assert out["status"] == "skipped"
    invoke.assert_not_awaited()
    assert calls["updates"] == []


async def test_lost_claim_on_first_delivery_skipped():
    from app.jobs import run_comparison as rc

    db, calls = _chain({"comparisons": _cmp("pending")})
    original = db.execute.side_effect
    # conditional UPDATE returns no rows -> another delivery claimed it
    db.execute.side_effect = lambda: SimpleNamespace(data=[]) if calls["updates"] else original()
    with patch.object(rc, "_supabase", return_value=db):
        out = await rc.run_comparison(_vercel_ctx(1), "c")
    assert out["status"] == "skipped"


async def test_resume_enqueues_scoring_for_unscored_successes_only():
    from app.jobs import run_comparison as rc

    db, _ = _chain({
        "comparisons": _cmp("running", model_ids=["m1", "m2", "m3"]),
        "comparison_results": [
            {"id": "r1", "model_id": "m1", "error_message": None, "scores": None},
            {"id": "r2", "model_id": "m2", "error_message": None, "scores": {"eval_model_id": "j"}},
            {"id": "r3", "model_id": "m3", "error_message": "boom", "scores": None},
        ],
        "model_configurations": [{"model_id": m, "provider": "p"} for m in ("m1", "m2", "m3")],
    })
    redis = AsyncMock()
    with patch.object(rc, "_supabase", return_value=db), patch.object(rc, "_invoke_model", AsyncMock()):
        out = await rc.run_comparison(_vercel_ctx(2, redis), "c")
    assert out["status"] == "complete"
    redis.enqueue_job.assert_awaited_once_with("score_outputs", result_id="r1", comparison_id="c")


async def test_insert_conflict_reconciles_and_never_downgrades():
    from app.jobs import run_comparison as rc

    db, calls = _chain({
        "comparisons": _cmp("running"),
        "comparison_results": [],
        "model_configurations": [{"model_id": "m1", "provider": "p", "input_cost_per_1k": 0, "output_cost_per_1k": 0}],
    })
    existing = {"id": "r9", "model_id": "m1", "error_message": None, "scores": None}
    base = db.execute.side_effect
    seen = {"insert_failed": False}

    def execute():
        if db.from_.call_args[0][0] == "comparison_results" and calls["inserts"]:
            if not seen["insert_failed"]:
                seen["insert_failed"] = True
                raise RuntimeError("duplicate key")
            return SimpleNamespace(data=[existing])
        return base()

    db.execute.side_effect = execute
    invoke = AsyncMock(return_value={"output_text": "o", "input_tokens": 1, "output_tokens": 1, "latency_ms": 1})
    with patch.object(rc, "_supabase", return_value=db), patch.object(rc, "_invoke_model", invoke):
        out = await rc.run_comparison(_vercel_ctx(2), "c")
    assert out["status"] == "complete"
    assert out["results"] == [{"model_id": "m1", "status": "success", "resumed": True}]
    assert not [i for i in calls["inserts"] if i[1].get("error_message")]  # no failure recorded
    db.neq.assert_called_with("status", "complete")  # final write cannot downgrade `complete`


async def test_transient_error_propagates_then_fails_on_final_delivery():
    from app.jobs import run_comparison as rc

    db, calls = _chain({"comparisons": _cmp("pending")})
    boom = AsyncMock(side_effect=ConnectionError("db"))
    with patch.object(rc, "_supabase", return_value=db), patch.object(rc, "_run_comparison_inner", boom):
        with pytest.raises(ConnectionError):
            await rc.run_comparison(_vercel_ctx(1), "c")
        assert calls["updates"] == []  # not marked failed before the final delivery
        out = await rc.run_comparison(_vercel_ctx(5), "c")
        assert out["status"] == "failed"
        assert len(calls["updates"]) == 1
        table, payload = calls["updates"][0]
        assert table == "comparisons" and payload["status"] == "failed"
        assert payload["completed_at"]  # terminal failure is timestamped
        # ARQ path (no delivery) unchanged: swallowed and marked failed
        out = await rc.run_comparison({}, "c")
        assert out["status"] == "failed"


async def test_consumer_retries_run_comparison_transient_via_real_dispatch():
    from vercel.queue import RetryAfter

    from app import queue_consumer as qc
    from app.jobs import run_comparison as rc

    db, _ = _chain({"comparisons": _cmp("pending")})
    boom = AsyncMock(side_effect=ConnectionError("db"))
    with patch.object(rc, "_supabase", return_value=db), patch.object(rc, "_run_comparison_inner", boom):
        with pytest.raises(RetryAfter):
            await qc.handle_job(_msg("run_comparison", {"comparison_id": "c"}, 1))
