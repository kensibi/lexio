import pytest
from fastapi.testclient import TestClient

from app.config import Settings, redis_enabled


@pytest.mark.parametrize("url", ["", "none", " None ", "DISABLED", "off"])
def test_redis_disabled_values(url):
    assert redis_enabled(url) is False


def test_redis_enabled_for_real_url():
    assert redis_enabled("redis://localhost:6379/0") is True
    assert redis_enabled("rediss://default:pw@host:6379") is True


def test_lifespan_sets_redis_none_for_sentinel(monkeypatch):
    import app.main as main

    monkeypatch.setattr(main, "get_settings", lambda: Settings(REDIS_URL="none", DATABASE_URL=""))
    with TestClient(main.app) as client:
        assert client.get("/health").status_code == 200
        assert main.app.state.redis is None


@pytest.mark.parametrize("vercel,expected_calls", [("1", 0), (None, 1)])
def test_worker_pool_skipped_on_vercel(monkeypatch, vercel, expected_calls):
    import app.main as main

    calls = []

    async def fake_init(url):
        calls.append(url)

    monkeypatch.setattr(main, "get_settings", lambda: Settings(REDIS_URL="none", DATABASE_URL="postgresql://u@h/db"))
    monkeypatch.setattr(main, "init_worker_pool", fake_init)
    if vercel:
        monkeypatch.setenv("VERCEL", vercel)
    else:
        monkeypatch.delenv("VERCEL", raising=False)
    with TestClient(main.app):
        pass
    assert len(calls) == expected_calls
