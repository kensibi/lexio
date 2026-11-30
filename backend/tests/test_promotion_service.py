"""Promotion service: authorization, RPC mapping, audit and webhook enqueue."""
from __future__ import annotations

from unittest.mock import AsyncMock

import pytest

from app import tracing
from app.models.auth import ApiKeyContext, UserContext
from app.services import promotion
from app.services.promotion import PromotionError
from tests.fakes import FakeApiError, FakeDb

ORG_A, ORG_B = "org-a", "org-b"
A1 = "aaaaaaaa-0000-0000-0000-000000000001"  # org A "greet"
A2 = "aaaaaaaa-0000-0000-0000-000000000002"  # org A "other"
B1 = "bbbbbbbb-0000-0000-0000-000000000001"  # org B, also slugged "greet"
V1 = "cccccccc-0000-0000-0000-000000000001"
V2 = "cccccccc-0000-0000-0000-000000000002"

CHANGED = {
    "changed": True, "already_live": False, "dry_run": False, "prompt_id": A1, "action": "promote",
    "from": {"id": V1, "version_number": 1}, "to": {"id": V2, "version_number": 2}, "event_id": "evt-1",
}


@pytest.fixture(autouse=True)
def _clear_trace():
    tracing._current.set(None)
    yield
    tracing._current.set(None)


def key_ctx(org=ORG_A, scopes=("read", "promote"), prompt_ids=None, key_id="key-1"):
    return ApiKeyContext(org_id=org, api_key_id=key_id, scopes=list(scopes), prompt_ids=prompt_ids)


def user_ctx(role="admin", org=ORG_A):
    return UserContext(user_id="user-1", org_id=org, role=role, jwt_token="tok")


@pytest.fixture
def db(mocker):
    fake = FakeDb({
        "prompts": [
            {"id": A1, "slug": "greet", "organisation_id": ORG_A, "deleted_at": None},
            {"id": A2, "slug": "other", "organisation_id": ORG_A, "deleted_at": None},
            {"id": B1, "slug": "greet", "organisation_id": ORG_B, "deleted_at": None},
        ],
        "prompt_versions": [
            {"id": V1, "prompt_id": A1, "version_number": 1},
            {"id": V2, "prompt_id": A1, "version_number": 2},
        ],
        "webhooks": [],
        "promotion_events": [],
    })
    fake.rpc_result = dict(CHANGED)
    mocker.patch("app.services.promotion._service_client", return_value=fake)
    mocker.patch("app.services.promotion.enqueue", new=AsyncMock())
    mocker.patch("app.services.promotion.record_audit_event")
    return fake


# ------------------------------------------------------------- resolve + authz
def test_resolve_prompt_by_id_and_by_slug(db):
    assert promotion.resolve_prompt(db, ORG_A, A1)["slug"] == "greet"
    assert promotion.resolve_prompt(db, ORG_A, "greet")["id"] == A1


def test_resolve_prompt_slug_is_scoped_to_the_callers_org(db):
    assert promotion.resolve_prompt(db, ORG_B, "greet")["id"] == B1  # same slug, other org


def test_resolve_prompt_unknown_is_404(db):
    with pytest.raises(PromotionError) as e:
        promotion.resolve_prompt(db, ORG_A, "nope")
    assert e.value.status_code == 404


def test_authorize_key_without_promote_scope_403_even_with_admin():
    with pytest.raises(PromotionError) as e:
        promotion.authorize(key_ctx(scopes=("read", "write", "admin")), {"id": A1})
    assert e.value.status_code == 403
    assert e.value.payload["error"] == "missing_promote_scope"


def test_authorize_key_with_promote_scope_ok():
    promotion.authorize(key_ctx(), {"id": A1})


def test_authorize_key_outside_allowlist_404():
    with pytest.raises(PromotionError) as e:
        promotion.authorize(key_ctx(prompt_ids=[A2]), {"id": A1})
    assert e.value.status_code == 404
    assert e.value.payload == {"error": "prompt_not_found"}


def test_authorize_key_inside_allowlist_ok():
    promotion.authorize(key_ctx(prompt_ids=[A1]), {"id": A1})


@pytest.mark.parametrize("role,ok", [("viewer", False), ("member", False), ("admin", True), ("owner", True)])
def test_authorize_user_roles(role, ok):
    if ok:
        promotion.authorize(user_ctx(role), {"id": A1})
    else:
        with pytest.raises(PromotionError) as e:
            promotion.authorize(user_ctx(role), {"id": A1})
        assert e.value.status_code == 403


# ---------------------------------------------------------------------- promote
async def test_cross_org_prompt_is_404_and_never_reaches_the_database_function(db):
    with pytest.raises(PromotionError) as e:
        await promotion.promote(key_ctx(org=ORG_B), A1, version_number=2)  # A1 belongs to org A
    assert e.value.status_code == 404
    assert db.rpc_calls == []


async def test_promote_calls_rpc_with_actor_and_request_id(db):
    tracing.start_trace("req-123")
    out = await promotion.promote(key_ctx(), "greet", version_number=2, expected_current_version=1)
    name, params = db.rpc_calls[0]
    assert name == "promote_version_for_org"
    assert params == {
        "p_org_id": ORG_A, "p_prompt_id": A1, "p_version_id": V2,
        "p_actor_type": "api_key", "p_actor_id": "key-1", "p_api_key_id": "key-1",
        "p_request_id": "req-123", "p_expected_current_version": 1, "p_dry_run": False,
    }
    assert out["changed"] is True and out["slug"] == "greet" and out["request_id"] == "req-123"


async def test_promote_by_version_id(db):
    await promotion.promote(user_ctx(), A1, version_id=V1)
    _, params = db.rpc_calls[0]
    assert params["p_version_id"] == V1
    assert params["p_actor_type"] == "user" and params["p_api_key_id"] is None


@pytest.mark.parametrize("kwargs", [{}, {"version_id": V1, "version_number": 1}])
async def test_promote_requires_exactly_one_version_selector(db, kwargs):
    with pytest.raises(PromotionError) as e:
        await promotion.promote(key_ctx(), "greet", **kwargs)
    assert e.value.status_code == 422
    assert db.rpc_calls == []


async def test_promote_unknown_version_404(db):
    with pytest.raises(PromotionError) as e:
        await promotion.promote(key_ctx(), "greet", version_number=99)
    assert e.value.status_code == 404
    assert e.value.payload == {"error": "version_not_found"}


async def test_promote_forbidden_key_never_reaches_rpc(db):
    with pytest.raises(PromotionError) as e:
        await promotion.promote(key_ctx(scopes=("read",)), "greet", version_number=2)
    assert e.value.status_code == 403 and db.rpc_calls == []


async def test_promote_stale_expected_version_maps_to_409_with_current_version(db):
    db.rpc_error = FakeApiError("LX409", "stale_expected_version", "3")
    with pytest.raises(PromotionError) as e:
        await promotion.promote(key_ctx(), "greet", version_number=2, expected_current_version=1)
    assert e.value.status_code == 409
    assert e.value.payload == {"error": "stale_expected_version", "current_version": 3}


async def test_promote_stale_with_no_live_version_has_null_current(db):
    db.rpc_error = FakeApiError("LX409", "stale_expected_version", "")
    with pytest.raises(PromotionError) as e:
        await promotion.promote(key_ctx(), "greet", version_number=2, expected_current_version=1)
    assert e.value.payload["current_version"] is None


@pytest.mark.parametrize("code,msg,status", [("LX404", "prompt_not_found", 404), ("LX405", "version_not_found", 404)])
async def test_promote_maps_not_found_errors(db, code, msg, status):
    db.rpc_error = FakeApiError(code, msg)
    with pytest.raises(PromotionError) as e:
        await promotion.promote(key_ctx(), "greet", version_number=2)
    assert e.value.status_code == status and e.value.payload == {"error": msg}


async def test_promote_unexpected_database_error_propagates(db):
    db.rpc_error = FakeApiError("XX000", "boom")
    with pytest.raises(FakeApiError):
        await promotion.promote(key_ctx(), "greet", version_number=2)


async def test_promote_audits_only_when_changed(db, mocker):
    audit = mocker.patch("app.services.promotion.record_audit_event")
    await promotion.promote(key_ctx(), "greet", version_number=2)
    audit.assert_called_once()
    args, kwargs = audit.call_args
    assert args[1:4] == ("prompt_version.promote", "prompt_version", V2)
    assert kwargs["before"] == {"prompt_id": A1, "version_number": 1}
    assert kwargs["after"]["version_number"] == 2
    assert not {"template", "template_text", "user_prompt_template", "system_prompt"} & set(kwargs["after"])

    audit.reset_mock()
    db.rpc_result = {**CHANGED, "changed": False, "already_live": True, "event_id": None}
    await promotion.promote(key_ctx(), "greet", version_number=2)
    audit.assert_not_called()


async def test_dry_run_neither_audits_nor_notifies(db, mocker):
    audit = mocker.patch("app.services.promotion.record_audit_event")
    notify = mocker.patch("app.services.promotion.notify_webhooks", new=AsyncMock())
    db.rpc_result = {**CHANGED, "changed": False, "dry_run": True, "event_id": None}
    out = await promotion.promote(key_ctx(), "greet", version_number=2, dry_run=True)
    assert out["dry_run"] is True
    assert db.rpc_calls[0][1]["p_dry_run"] is True
    audit.assert_not_called()
    notify.assert_not_awaited()


async def test_already_live_returns_changed_false_and_does_not_notify(db, mocker):
    notify = mocker.patch("app.services.promotion.notify_webhooks", new=AsyncMock())
    db.rpc_result = {**CHANGED, "changed": False, "already_live": True, "event_id": None}
    out = await promotion.promote(key_ctx(), "greet", version_number=2)
    assert out["changed"] is False and out["already_live"] is True
    notify.assert_not_awaited()


async def test_promote_still_succeeds_when_webhook_enqueue_fails(db, mocker):
    db.tables["webhooks"] = [{"id": "h1", "organisation_id": ORG_A, "is_active": True, "events": ["prompt.stable.updated"]}]
    mocker.patch("app.services.promotion.enqueue", new=AsyncMock(side_effect=RuntimeError("queue down")))
    out = await promotion.promote(key_ctx(), "greet", version_number=2)
    assert out["changed"] is True


# --------------------------------------------------------------------- rollback
async def test_rollback_calls_rpc_and_audits(db, mocker):
    audit = mocker.patch("app.services.promotion.record_audit_event")
    db.rpc_result = {**CHANGED, "action": "rollback", "from": {"id": V2, "version_number": 2}, "to": {"id": V1, "version_number": 1}}
    out = await promotion.rollback(key_ctx(), "greet", to_version=None, expected_current_version=2)
    name, params = db.rpc_calls[0]
    assert name == "rollback_prompt_for_org"
    assert params["p_to_version_number"] is None and params["p_expected_current_version"] == 2
    assert out["action"] == "rollback"
    assert audit.call_args.args[1] == "prompt_version.rollback"


async def test_rollback_no_target_maps_to_409(db):
    db.rpc_error = FakeApiError("LX410", "no_rollback_target")
    with pytest.raises(PromotionError) as e:
        await promotion.rollback(key_ctx(), "greet", to_version=None)
    assert e.value.status_code == 409
    assert e.value.payload["error"] == "no_rollback_target"


async def test_rollback_forbidden_without_promote_scope(db):
    with pytest.raises(PromotionError) as e:
        await promotion.rollback(key_ctx(scopes=("read", "write")), "greet", to_version=1)
    assert e.value.status_code == 403 and db.rpc_calls == []


# ----------------------------------------------------------------------- notify
async def test_notify_webhooks_enqueues_only_subscribed_active_hooks(db, mocker):
    enqueue = mocker.patch("app.services.promotion.enqueue", new=AsyncMock())
    db.tables["webhooks"] = [
        {"id": "h-ok", "organisation_id": ORG_A, "is_active": True, "events": ["prompt.stable.updated", "quota.warning"]},
        {"id": "h-other-event", "organisation_id": ORG_A, "is_active": True, "events": ["comparison.complete"]},
        {"id": "h-inactive", "organisation_id": ORG_A, "is_active": False, "events": ["prompt.stable.updated"]},
        {"id": "h-other-org", "organisation_id": ORG_B, "is_active": True, "events": ["prompt.stable.updated"]},
    ]
    tracing.start_trace("req-9")
    await promotion.promote(key_ctx(), "greet", version_number=2)
    enqueue.assert_awaited_once()
    assert enqueue.await_args.args == ("deliver_webhook",)
    kwargs = enqueue.await_args.kwargs
    assert kwargs["webhook_id"] == "h-ok" and kwargs["event_type"] == "prompt.stable.updated"
    assert kwargs["payload"] == {
        "prompt_id": A1, "slug": "greet", "action": "promote", "from_version": 1, "to_version": 2,
        "actor_type": "api_key", "request_id": "req-9",
    }


async def test_one_failed_enqueue_does_not_stop_the_other_subscribers(db, mocker):
    """Each webhook is announced independently: a failure for one must not skip the rest."""
    enqueue = mocker.patch(
        "app.services.promotion.enqueue",
        new=AsyncMock(side_effect=[RuntimeError("queue rejected the first"), None, None]),
    )
    db.tables["webhooks"] = [
        {"id": f"h{i}", "organisation_id": ORG_A, "is_active": True, "events": ["prompt.stable.updated"]}
        for i in (1, 2, 3)
    ]
    out = await promotion.promote(key_ctx(), "greet", version_number=2)
    assert out["changed"] is True
    assert [c.kwargs["webhook_id"] for c in enqueue.await_args_list] == ["h1", "h2", "h3"]


async def test_notify_webhooks_swallows_database_errors(mocker):
    mocker.patch("app.services.promotion._service_client", side_effect=RuntimeError("db down"))
    enqueue = mocker.patch("app.services.promotion.enqueue", new=AsyncMock())
    await promotion.notify_webhooks(ORG_A, {"id": A1, "slug": "greet"}, dict(CHANGED), key_ctx())  # must not raise
    enqueue.assert_not_awaited()


# ---------------------------------------------------------------------- history
async def test_history_returns_events_for_own_org_newest_first(db):
    db.tables["promotion_events"] = [
        {"id": "e1", "seq": 1, "org_id": ORG_A, "prompt_id": A1, "kind": "promote", "from_version_number": None, "to_version_number": 1,
         "actor_type": "api_key", "actor_id": "key-1", "api_key_id": "key-1", "request_id": "r1", "created_at": "t1"},
        {"id": "e2", "seq": 2, "org_id": ORG_A, "prompt_id": A1, "kind": "promote", "from_version_number": 1, "to_version_number": 2,
         "actor_type": "user", "actor_id": "u1", "api_key_id": None, "request_id": "r2", "created_at": "t2"},
        {"id": "e3", "seq": 3, "org_id": ORG_B, "prompt_id": B1, "kind": "promote", "from_version_number": None, "to_version_number": 1,
         "actor_type": "user", "actor_id": "u9", "api_key_id": None, "request_id": "r3", "created_at": "t3"},
    ]
    rows = await promotion.history(key_ctx(scopes=("read",)), "greet")
    assert [r["id"] for r in rows] == ["e2", "e1"]
    assert "org_id" not in rows[0]


async def test_history_cross_org_is_404(db):
    with pytest.raises(PromotionError) as e:
        await promotion.history(key_ctx(org=ORG_B), A1)
    assert e.value.status_code == 404


async def test_history_respects_the_keys_allowlist(db):
    with pytest.raises(PromotionError) as e:
        await promotion.history(key_ctx(prompt_ids=[A2]), "greet")
    assert e.value.status_code == 404


async def test_history_user_needs_member_or_above(db):
    with pytest.raises(PromotionError) as e:
        await promotion.history(user_ctx("viewer"), "greet")
    assert e.value.status_code == 403
    await promotion.history(user_ctx("member"), "greet")


@pytest.mark.parametrize("limit,expected", [(0, 1), (-5, 1), (50, 50), (10_000, 200)])
async def test_history_limit_is_clamped(db, limit, expected):
    await promotion.history(user_ctx("admin"), "greet", limit=limit)
    assert db.limit_n == expected
