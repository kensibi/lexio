import pytest
from fastapi.testclient import TestClient
from unittest.mock import AsyncMock, MagicMock
import fakeredis

from app.main import app
from app.config import Settings, get_settings

TEST_SETTINGS = Settings(
    SUPABASE_URL="http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY="test-service-key",
    SUPABASE_PUBLISHABLE_KEY="test-publishable-key",
    SUPABASE_JWT_SECRET="test-secret-at-least-32-characters-long-for-hs256",
    REDIS_URL="redis://localhost:6379/0",
    ENVIRONMENT="test",
)


@pytest.fixture
def test_settings():
    return TEST_SETTINGS


@pytest.fixture
def test_client(test_settings):
    app.dependency_overrides[get_settings] = lambda: test_settings
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


@pytest.fixture
def mock_supabase(mocker):
    mock = MagicMock()
    mock.schema.return_value = mock
    mock.table.return_value = mock
    mock.select.return_value = mock
    mock.eq.return_value = mock
    mock.single.return_value = AsyncMock(return_value={"data": None, "error": None})
    return mock


@pytest.fixture
def fake_redis():
    return fakeredis.FakeRedis(decode_responses=True)
