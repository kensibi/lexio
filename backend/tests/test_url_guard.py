"""assert_public_https_url + the webhook-create route that uses it."""
from __future__ import annotations

import socket
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth.dependencies import get_user_context
from app.models.auth import UserContext
from app.routes.dashboard import router as dashboard_router
from app.services.url_guard import UnsafeUrl, assert_public_https_url

PUBLIC = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))]


def resolves_to(mocker, *addresses):
    infos = []
    for addr in addresses:
        family = socket.AF_INET6 if ":" in addr else socket.AF_INET
        infos.append((family, socket.SOCK_STREAM, 6, "", (addr, 443)))
    mocker.patch("app.services.url_guard.socket.getaddrinfo", return_value=infos)


def test_accepts_https_url_resolving_to_a_public_address(mocker):
    resolves_to(mocker, "93.184.216.34")
    assert_public_https_url("https://hooks.example.com/lexio")


@pytest.mark.parametrize("url", [
    "http://example.com/hook",            # not https
    "ftp://example.com/hook",
    "https://",                            # no host
    "https://user:pw@example.com/hook",    # credentials in URL
    "https://127.0.0.1/hook",              # loopback
    "https://10.0.0.5/hook",               # private
    "https://192.168.1.10/hook",
    "https://172.16.0.1/hook",
    "https://169.254.169.254/latest/meta-data",  # link-local / cloud metadata
    "https://0.0.0.0/hook",                # unspecified
    "https://100.64.0.1/hook",             # carrier-grade NAT
    "https://224.0.0.1/hook",              # multicast
    "https://[::1]/hook",
    "https://[fe80::1]/hook",
    "https://[fc00::1]/hook",
    "https://[::ffff:10.0.0.1]/hook",      # IPv4-mapped private
    "https://[::ffff:127.0.0.1]/hook",
])
def test_rejects_unsafe_urls(url):
    with pytest.raises(UnsafeUrl):
        assert_public_https_url(url)


def test_rejects_hostname_that_resolves_to_a_private_address(mocker):
    resolves_to(mocker, "10.1.2.3")
    with pytest.raises(UnsafeUrl):
        assert_public_https_url("https://innocent.example.com/hook")


def test_rejects_when_any_resolved_address_is_private(mocker):
    resolves_to(mocker, "93.184.216.34", "10.0.0.7")  # DNS answer mixing public and private
    with pytest.raises(UnsafeUrl):
        assert_public_https_url("https://mixed.example.com/hook")


def test_rejects_host_that_does_not_resolve(mocker):
    mocker.patch("app.services.url_guard.socket.getaddrinfo", side_effect=socket.gaierror("nope"))
    with pytest.raises(UnsafeUrl):
        assert_public_https_url("https://does-not-exist.example.com/hook")


# ----------------------------------------------------------- webhook create route
app = FastAPI()
app.include_router(dashboard_router)


@pytest.fixture
def admin():
    app.dependency_overrides[get_user_context] = lambda: UserContext(user_id="u", org_id="org-1", role="admin", jwt_token="t")
    yield
    app.dependency_overrides.clear()


def test_create_webhook_rejects_private_address(mocker, admin):
    db = MagicMock()
    mocker.patch("app.routes.dashboard.webhooks._service_client", return_value=db)
    r = TestClient(app).post("/dashboard/webhooks", json={"url": "https://10.0.0.5/hook", "events": ["prompt.stable.updated"]})
    assert r.status_code == 400
    db.schema.assert_not_called()  # nothing stored


def test_create_webhook_rejects_http(mocker, admin):
    db = MagicMock()
    mocker.patch("app.routes.dashboard.webhooks._service_client", return_value=db)
    r = TestClient(app).post("/dashboard/webhooks", json={"url": "http://example.com/hook", "events": ["prompt.stable.updated"]})
    assert r.status_code == 400
    db.schema.assert_not_called()


def test_create_webhook_accepts_public_https(mocker, admin):
    resolves_to(mocker, "93.184.216.34")
    db = MagicMock()
    db.schema.return_value = db
    db.from_.return_value = db
    db.insert.return_value = db
    db.select.return_value = db
    db.execute.return_value = MagicMock(data=[{"id": "w1", "url": "https://hooks.example.com/x", "events": [], "created_at": "t"}])
    mocker.patch("app.routes.dashboard.webhooks._service_client", return_value=db)
    mocker.patch("app.routes.dashboard.webhooks.record_audit_event")
    r = TestClient(app).post("/dashboard/webhooks", json={"url": "https://hooks.example.com/x", "events": ["prompt.stable.updated"]})
    assert r.status_code == 201
    assert "signing_secret" in r.json()
