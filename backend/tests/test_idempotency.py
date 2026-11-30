"""Idempotency-Key store: replay, mismatch, expiry, failure isolation."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app.services import idempotency
from app.services.promotion import PromotionError
from tests.fakes import FakeDb

ORG = "org-a"
ROUTE = "promote:greet"


@pytest.fixture
def db(mocker):
    fake = FakeDb({"idempotency_keys": []})
    mocker.patch("app.services.idempotency._service_client", return_value=fake)
    return fake


@pytest.mark.parametrize("key", ["a", "ci-run-42", "build_1.2:3", "x" * 128])
def test_valid_keys(key):
    assert idempotency.valid_key(key)


@pytest.mark.parametrize("key", ["", "x" * 129, "has space", "new\nline", "semi;colon", "ünï"])
def test_invalid_keys(key):
    assert not idempotency.valid_key(key)


def test_request_hash_ignores_dict_order_but_not_content():
    a = idempotency.request_hash("promote:greet", {"version_number": 2, "dry_run": False})
    b = idempotency.request_hash("promote:greet", {"dry_run": False, "version_number": 2})
    c = idempotency.request_hash("promote:greet", {"version_number": 3, "dry_run": False})
    d = idempotency.request_hash("rollback:greet", {"version_number": 2, "dry_run": False})
    assert a == b and a != c and a != d


async def test_lookup_miss_returns_none(db):
    assert await idempotency.lookup(ORG, "k1", ROUTE, "h") is None


async def test_store_then_lookup_replays(db):
    await idempotency.store(ORG, "k1", ROUTE, "h", 200, {"changed": True})
    table, row, kwargs = db.upserts[0]
    assert table == "idempotency_keys"
    assert row["org_id"] == ORG and row["key"] == "k1" and row["route"] == ROUTE
    assert kwargs.get("ignore_duplicates") is True  # first writer wins
    db.tables["idempotency_keys"].append({**row, "created_at": datetime.now(timezone.utc).isoformat()})
    hit = await idempotency.lookup(ORG, "k1", ROUTE, "h")
    assert hit == {"status_code": 200, "response": {"changed": True}}


async def test_same_key_with_different_request_is_422(db):
    db.tables["idempotency_keys"].append({
        "org_id": ORG, "key": "k1", "route": ROUTE, "request_hash": "h-original",
        "status_code": 200, "response": {}, "created_at": datetime.now(timezone.utc).isoformat(),
    })
    with pytest.raises(PromotionError) as e:
        await idempotency.lookup(ORG, "k1", ROUTE, "h-different")
    assert e.value.status_code == 422
    assert e.value.payload == {"error": "idempotency_key_reused"}


async def test_keys_are_scoped_to_the_org(db):
    db.tables["idempotency_keys"].append({
        "org_id": "org-b", "key": "k1", "route": ROUTE, "request_hash": "h",
        "status_code": 200, "response": {"secret": "other org"}, "created_at": datetime.now(timezone.utc).isoformat(),
    })
    assert await idempotency.lookup(ORG, "k1", ROUTE, "h") is None


async def test_expired_entries_are_ignored(db):
    old = (datetime.now(timezone.utc) - timedelta(hours=25)).isoformat()
    db.tables["idempotency_keys"].append({
        "org_id": ORG, "key": "k1", "route": ROUTE, "request_hash": "h",
        "status_code": 200, "response": {}, "created_at": old,
    })
    assert await idempotency.lookup(ORG, "k1", ROUTE, "h") is None


async def test_store_never_raises(mocker):
    mocker.patch("app.services.idempotency._service_client", side_effect=RuntimeError("db down"))
    await idempotency.store(ORG, "k1", ROUTE, "h", 200, {})  # must not raise


async def test_lookup_database_failure_propagates_so_the_caller_does_not_double_apply(mocker):
    """If we cannot tell whether this key was already used, failing is safer than proceeding."""
    mocker.patch("app.services.idempotency._service_client", side_effect=RuntimeError("db down"))
    with pytest.raises(RuntimeError):
        await idempotency.lookup(ORG, "k1", ROUTE, "h")
