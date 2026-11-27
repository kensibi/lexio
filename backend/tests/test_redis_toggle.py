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
