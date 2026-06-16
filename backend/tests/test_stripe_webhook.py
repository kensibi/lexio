"""Tests for app/routes/webhooks/stripe.py."""
from __future__ import annotations

import hashlib
import hmac
import json
import time
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routes.webhooks.stripe import router, _verify_stripe_signature
from app.config import Settings


TEST_SETTINGS = Settings(
    SUPABASE_URL="http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY="svc",
    SUPABASE_ANON_KEY="anon",
    SUPABASE_JWT_SECRET="test-secret-at-least-32-characters-long",
    STRIPE_WEBHOOK_SECRET="whsec_test",
    STRIPE_SECRET_KEY="sk_test_key",
    REDIS_URL="redis://localhost:6379/0",
)


def _make_sig_header(payload: bytes, secret: str, timestamp: int | None = None) -> str:
    ts = timestamp or int(time.time())
    signed = f"{ts}.{payload.decode()}"
    sig = hmac.new(secret.encode(), signed.encode(), hashlib.sha256).hexdigest()
    return f"t={ts},v1={sig}"


def test_verify_stripe_signature_valid():
    payload = b'{"type":"test"}'
    secret = "whsec_test"
    sig_header = _make_sig_header(payload, secret)
    assert _verify_stripe_signature(payload, sig_header, secret) is True


def test_verify_stripe_signature_wrong_secret():
    payload = b'{"type":"test"}'
    sig_header = _make_sig_header(payload, "correct_secret")
    assert _verify_stripe_signature(payload, sig_header, "wrong_secret") is False


def test_verify_stripe_signature_missing_timestamp():
    payload = b'{"type":"test"}'
    assert _verify_stripe_signature(payload, "v1=abc123", "secret") is False


def test_verify_stripe_signature_missing_v1():
    payload = b'{"type":"test"}'
    assert _verify_stripe_signature(payload, "t=12345", "secret") is False


def test_verify_stripe_signature_malformed_header():
    payload = b'{"type":"test"}'
    assert _verify_stripe_signature(payload, "notvalid", "secret") is False


def _stripe_app():
    a = FastAPI()
    a.include_router(router)
    return a


def _post_stripe_event(client, event_dict: dict, secret: str = "whsec_test"):
    body = json.dumps(event_dict).encode()
    sig_header = _make_sig_header(body, secret)
    return client.post(
        "/webhooks/stripe",
        content=body,
        headers={"stripe-signature": sig_header, "Content-Type": "application/json"},
    )


def _mock_db(data=None):
    m = MagicMock()
    m.schema.return_value = m
    m.from_.return_value = m
    m.select.return_value = m
    m.eq.return_value = m
    m.single.return_value = m
    m.update.return_value = m
    r = MagicMock()
    r.data = data
    m.execute.return_value = r
    return m


def test_stripe_webhook_invalid_signature():
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS):
        client = TestClient(a)
        resp = client.post(
            "/webhooks/stripe",
            content=b'{}',
            headers={"stripe-signature": "t=1,v1=badsig", "Content-Type": "application/json"},
        )
    assert resp.status_code == 400
    assert "Invalid Stripe signature" in resp.json()["detail"]


def test_stripe_webhook_subscription_updated():
    event = {
        "type": "customer.subscription.updated",
        "data": {"object": {
            "id": "sub_1", "customer": "cus_1",
            "items": {"data": [{"id": "si_1", "price": {"id": "price_pro"}}]},
        }},
    }
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS), \
         patch("app.routes.webhooks.stripe._supabase", return_value=_mock_db(data={"id": "org-1"})):
        resp = _post_stripe_event(TestClient(a), event)
    assert resp.status_code == 200
    assert resp.json()["received"] is True


def test_stripe_webhook_subscription_updated_org_not_found():
    event = {
        "type": "customer.subscription.updated",
        "data": {"object": {
            "id": "sub_1", "customer": "cus_unknown",
            "items": {"data": [{"id": "si_1", "price": {"id": "price_pro"}}]},
        }},
    }
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS), \
         patch("app.routes.webhooks.stripe._supabase", return_value=_mock_db(data=None)):
        resp = _post_stripe_event(TestClient(a), event)
    assert resp.status_code == 200


def test_stripe_webhook_subscription_created():
    event = {
        "type": "customer.subscription.created",
        "data": {"object": {
            "id": "sub_2", "customer": "cus_2",
            "items": {"data": [{"id": "si_2", "price": {"id": "price_team"}}]},
        }},
    }
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS), \
         patch("app.routes.webhooks.stripe._supabase", return_value=_mock_db(data={"id": "org-2"})):
        resp = _post_stripe_event(TestClient(a), event)
    assert resp.status_code == 200
    assert resp.json()["received"] is True


def test_stripe_webhook_subscription_deleted():
    event = {
        "type": "customer.subscription.deleted",
        "data": {"object": {"id": "sub_1", "customer": "cus_1"}},
    }
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS), \
         patch("app.routes.webhooks.stripe._supabase", return_value=_mock_db(data={"id": "org-2"})):
        resp = _post_stripe_event(TestClient(a), event)
    assert resp.status_code == 200
    assert resp.json()["received"] is True


def test_stripe_webhook_subscription_deleted_org_not_found():
    event = {
        "type": "customer.subscription.deleted",
        "data": {"object": {"id": "sub_x", "customer": "cus_gone"}},
    }
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS), \
         patch("app.routes.webhooks.stripe._supabase", return_value=_mock_db(data=None)):
        resp = _post_stripe_event(TestClient(a), event)
    assert resp.status_code == 200


def test_stripe_webhook_invoice_payment_failed():
    event = {
        "type": "invoice.payment_failed",
        "data": {"object": {"id": "inv_1", "customer": "cus_1"}},
    }
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS), \
         patch("app.routes.webhooks.stripe._supabase", return_value=_mock_db(data={"id": "org-3"})):
        resp = _post_stripe_event(TestClient(a), event)
    assert resp.status_code == 200


def test_stripe_webhook_invoice_payment_failed_org_not_found():
    event = {
        "type": "invoice.payment_failed",
        "data": {"object": {"id": "inv_2", "customer": "cus_gone"}},
    }
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS), \
         patch("app.routes.webhooks.stripe._supabase", return_value=_mock_db(data=None)):
        resp = _post_stripe_event(TestClient(a), event)
    assert resp.status_code == 200


def test_stripe_webhook_invoice_paid():
    event = {
        "type": "invoice.paid",
        "data": {"object": {"id": "inv_2", "customer": "cus_2"}},
    }
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS), \
         patch("app.routes.webhooks.stripe._supabase", return_value=_mock_db()):
        resp = _post_stripe_event(TestClient(a), event)
    assert resp.status_code == 200


def test_stripe_webhook_unknown_event_type():
    event = {
        "type": "charge.succeeded",
        "data": {"object": {"id": "ch_1"}},
    }
    a = _stripe_app()
    with patch("app.routes.webhooks.stripe.get_settings", return_value=TEST_SETTINGS), \
         patch("app.routes.webhooks.stripe._supabase", return_value=_mock_db()):
        resp = _post_stripe_event(TestClient(a), event)
    assert resp.status_code == 200
    assert resp.json()["received"] is True
