"""Tests for app/routes/dashboard/billing.py."""
from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import MagicMock, patch, AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.models.auth import UserContext
from app.routes.dashboard.billing import router

OWNER_CTX = UserContext(user_id="user-1", org_id="org-1", role="owner", jwt_token="tok")
ADMIN_CTX = UserContext(user_id="user-2", org_id="org-1", role="admin", jwt_token="tok2")


def _app():
    a = FastAPI()
    a.include_router(router)
    return a


def _mock_db(org_data=None):
    m = MagicMock()
    m.schema.return_value = m
    m.from_.return_value = m
    m.select.return_value = m
    m.eq.return_value = m
    m.single.return_value = m
    m.update.return_value = m
    r = MagicMock()
    r.data = org_data
    m.execute.return_value = r
    return m


# ---------------------------------------------------------------------------
# GET /billing/entitlement
# ---------------------------------------------------------------------------

def test_get_entitlement_free_plan():
    from app.auth.dependencies import get_user_context

    org = {"plan": "free", "byok_enabled": False}
    mock_db = _mock_db(org_data=org)

    a = _app()
    a.dependency_overrides[get_user_context] = lambda: ADMIN_CTX

    with patch("app.routes.dashboard.billing._service_client", return_value=mock_db):
        client = TestClient(a)
        resp = client.get("/billing/entitlement")

    assert resp.status_code == 200
    body = resp.json()
    assert body["plan"] == "free"
    assert body["concurrent_comparisons_allowed"] == 2
    assert body["byok_enabled"] is False
    assert "reset_at" in body


def test_get_entitlement_pro_plan():
    from app.auth.dependencies import get_user_context

    org = {"plan": "pro", "byok_enabled": True}
    mock_db = _mock_db(org_data=org)

    a = _app()
    a.dependency_overrides[get_user_context] = lambda: ADMIN_CTX

    with patch("app.routes.dashboard.billing._service_client", return_value=mock_db):
        client = TestClient(a)
        resp = client.get("/billing/entitlement")

    assert resp.status_code == 200
    body = resp.json()
    assert body["plan"] == "pro"
    assert body["concurrent_comparisons_allowed"] == 10
    assert body["byok_enabled"] is True


def test_get_entitlement_unknown_plan_defaults_to_free():
    """Unknown plan falls back to 'free' defaults."""
    from app.auth.dependencies import get_user_context

    org = {"plan": None, "byok_enabled": False}
    mock_db = _mock_db(org_data=org)

    a = _app()
    a.dependency_overrides[get_user_context] = lambda: ADMIN_CTX

    with patch("app.routes.dashboard.billing._service_client", return_value=mock_db):
        client = TestClient(a)
        resp = client.get("/billing/entitlement")

    assert resp.status_code == 200
    body = resp.json()
    assert body["plan"] == "free"


def test_get_entitlement_org_not_found():
    from app.auth.dependencies import get_user_context

    mock_db = _mock_db(org_data=None)

    a = _app()
    a.dependency_overrides[get_user_context] = lambda: ADMIN_CTX

    with patch("app.routes.dashboard.billing._service_client", return_value=mock_db):
        client = TestClient(a)
        resp = client.get("/billing/entitlement")

    assert resp.status_code == 404


def test_get_entitlement_requires_auth():
    """Without auth overrides, the endpoint should reject missing JWT."""
    a = _app()
    client = TestClient(a)
    resp = client.get("/billing/entitlement")
    assert resp.status_code == 401


def test_get_entitlement_reset_at_december():
    """Verify that December produces January of NEXT year (the reset_at bug fix)."""
    from app.auth.dependencies import get_user_context

    org = {"plan": "pro", "byok_enabled": False}
    mock_db = _mock_db(org_data=org)

    a = _app()
    a.dependency_overrides[get_user_context] = lambda: ADMIN_CTX

    # Freeze time to December
    frozen_now = datetime(2025, 12, 15, 10, 0, 0, tzinfo=timezone.utc)
    with patch("app.routes.dashboard.billing.datetime") as mock_dt:
        mock_dt.now.return_value = frozen_now
        # Allow replace() to work as normal
        mock_dt.side_effect = lambda *args, **kwargs: datetime(*args, **kwargs)

        with patch("app.routes.dashboard.billing._service_client", return_value=mock_db):
            client = TestClient(a)
            resp = client.get("/billing/entitlement")

    assert resp.status_code == 200
    body = resp.json()
    reset_at = body["reset_at"]
    # Should be 2026-01-01, not 2025-01-01
    assert reset_at.startswith("2026-01-01"), f"Expected 2026-01-01..., got {reset_at}"


# ---------------------------------------------------------------------------
# POST /billing/portal
# ---------------------------------------------------------------------------

def test_create_billing_portal_requires_owner():
    from app.auth.dependencies import get_user_context

    a = _app()
    a.dependency_overrides[get_user_context] = lambda: ADMIN_CTX  # admin, not owner

    client = TestClient(a)
    resp = client.post("/billing/portal", json={})
    assert resp.status_code == 403


def test_create_billing_portal_org_not_found():
    from app.auth.dependencies import get_user_context
    from app.config import get_settings
    from app.config import Settings

    mock_db = _mock_db(org_data=None)

    settings = Settings(
        SUPABASE_URL="http://localhost:54321",
        SUPABASE_SERVICE_ROLE_KEY="svc",
        SUPABASE_ANON_KEY="anon",
        SUPABASE_JWT_SECRET="test-secret-at-least-32-characters-long",
        STRIPE_SECRET_KEY="sk_test",
        REDIS_URL="redis://localhost:6379/0",
    )

    a = _app()
    a.dependency_overrides[get_user_context] = lambda: OWNER_CTX
    a.dependency_overrides[get_settings] = lambda: settings

    with patch("app.routes.dashboard.billing._service_client", return_value=mock_db):
        client = TestClient(a)
        resp = client.post("/billing/portal", json={"return_url": "https://example.com"})

    assert resp.status_code == 404


def test_create_billing_portal_existing_customer(httpx_mock):
    """If org already has a stripe_customer_id, go straight to portal session creation."""
    from app.auth.dependencies import get_user_context
    from app.config import get_settings
    from app.config import Settings

    org = {"id": "org-1", "name": "Acme", "stripe_customer_id": "cus_existing"}
    mock_db = _mock_db(org_data=org)

    settings = Settings(
        SUPABASE_URL="http://localhost:54321",
        SUPABASE_SERVICE_ROLE_KEY="svc",
        SUPABASE_ANON_KEY="anon",
        SUPABASE_JWT_SECRET="test-secret-at-least-32-characters-long",
        STRIPE_SECRET_KEY="sk_test_key",
        REDIS_URL="redis://localhost:6379/0",
    )

    httpx_mock.add_response(
        url="https://api.stripe.com/v1/billing_portal/sessions",
        json={"url": "https://billing.stripe.com/p/session123"},
        status_code=200,
    )

    a = _app()
    a.dependency_overrides[get_user_context] = lambda: OWNER_CTX
    a.dependency_overrides[get_settings] = lambda: settings

    with patch("app.routes.dashboard.billing._service_client", return_value=mock_db):
        client = TestClient(a)
        resp = client.post("/billing/portal", json={"return_url": "https://app.example.com"})

    assert resp.status_code == 200
    body = resp.json()
    assert "url" in body
    assert "billing.stripe.com" in body["url"]
