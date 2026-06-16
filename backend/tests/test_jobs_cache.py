"""Tests for app/jobs/cache.py."""
from __future__ import annotations

import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest


def _mock_db(orgs=None, org_detail=None, models=None):
    m = MagicMock()
    m.schema.return_value = m
    m.from_.return_value = m
    m.select.return_value = m
    m.eq.return_value = m
    m.single.return_value = m
    r = MagicMock()
    r.data = orgs or []
    m.execute.return_value = r
    return m


# ---------------------------------------------------------------------------
# refresh_model_configs
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_refresh_model_configs_caches_models():
    from app.jobs.cache import refresh_model_configs

    models = [{"model_id": "gpt-4", "provider": "openai"}]
    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    result = MagicMock()
    result.data = models
    mock_db.execute.return_value = result

    mock_redis = AsyncMock()

    with patch("app.jobs.cache._supabase", return_value=mock_db), \
         patch("app.jobs.cache.get_settings") as mock_settings:
        mock_settings.return_value.ENVIRONMENT = "test"

        ctx = {"redis": mock_redis}
        outcome = await refresh_model_configs(ctx)

    assert outcome["cached"] == 1
    assert outcome["environment"] == "test"
    mock_redis.set.assert_called_once()
    args, kwargs = mock_redis.set.call_args
    assert "lx:test:models:active" in args
    assert json.loads(args[1]) == models


@pytest.mark.asyncio
async def test_refresh_model_configs_empty_models():
    from app.jobs.cache import refresh_model_configs

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    result = MagicMock()
    result.data = []
    mock_db.execute.return_value = result

    mock_redis = AsyncMock()

    with patch("app.jobs.cache._supabase", return_value=mock_db), \
         patch("app.jobs.cache.get_settings") as mock_settings:
        mock_settings.return_value.ENVIRONMENT = "prod"

        ctx = {"redis": mock_redis}
        outcome = await refresh_model_configs(ctx)

    assert outcome["cached"] == 0


# ---------------------------------------------------------------------------
# bust_rate_limit_cache
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_bust_rate_limit_cache():
    from app.jobs.cache import bust_rate_limit_cache

    mock_redis = AsyncMock()

    with patch("app.jobs.cache.get_settings") as mock_settings:
        mock_settings.return_value.ENVIRONMENT = "test"

        ctx = {"redis": mock_redis}
        result = await bust_rate_limit_cache(ctx, org_id="org-xyz")

    assert result["busted"] is True
    assert result["org_id"] == "org-xyz"
    mock_redis.delete.assert_called_once_with("lx:test:limits:org-xyz")


# ---------------------------------------------------------------------------
# refresh_rate_limit_cache
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_refresh_rate_limit_cache_single_org():
    from app.jobs.cache import refresh_rate_limit_cache

    org_data = {
        "plan": "pro",
        "monthly_token_limit": None,
        "platform_invocations_per_month": None,
        "rate_limit_overrides": {},
    }

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.single.return_value = mock_db
    result = MagicMock()
    result.data = org_data
    mock_db.execute.return_value = result

    mock_redis = AsyncMock()

    with patch("app.jobs.cache._supabase", return_value=mock_db), \
         patch("app.jobs.cache.get_settings") as mock_settings:
        mock_settings.return_value.ENVIRONMENT = "test"

        ctx = {"redis": mock_redis}
        outcome = await refresh_rate_limit_cache(ctx, org_id="org-1")

    assert outcome["refreshed"] == 1
    mock_redis.set.assert_called_once()
    key_arg = mock_redis.set.call_args[0][0]
    assert "lx:test:limits:org-1" == key_arg


@pytest.mark.asyncio
async def test_refresh_rate_limit_cache_all_orgs():
    from app.jobs.cache import refresh_rate_limit_cache

    orgs = [{"id": "org-a"}, {"id": "org-b"}]
    org_detail = {
        "plan": "free",
        "monthly_token_limit": None,
        "platform_invocations_per_month": None,
        "rate_limit_overrides": [],
    }

    call_count = [0]

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.single.return_value = mock_db

    def execute_side():
        call_count[0] += 1
        r = MagicMock()
        if call_count[0] == 1:
            r.data = orgs  # all orgs
        else:
            r.data = org_detail  # per-org detail
        return r

    mock_db.execute.side_effect = execute_side

    mock_redis = AsyncMock()

    with patch("app.jobs.cache._supabase", return_value=mock_db), \
         patch("app.jobs.cache.get_settings") as mock_settings:
        mock_settings.return_value.ENVIRONMENT = "staging"

        ctx = {"redis": mock_redis}
        outcome = await refresh_rate_limit_cache(ctx)

    assert outcome["refreshed"] == 2
    assert mock_redis.set.call_count == 2


@pytest.mark.asyncio
async def test_refresh_rate_limit_cache_skips_missing_org():
    from app.jobs.cache import refresh_rate_limit_cache

    call_count = [0]

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.single.return_value = mock_db

    def execute_side():
        call_count[0] += 1
        r = MagicMock()
        if call_count[0] == 1:
            r.data = [{"id": "org-missing"}]
        else:
            r.data = None  # org detail not found
        return r

    mock_db.execute.side_effect = execute_side

    mock_redis = AsyncMock()

    with patch("app.jobs.cache._supabase", return_value=mock_db), \
         patch("app.jobs.cache.get_settings") as mock_settings:
        mock_settings.return_value.ENVIRONMENT = "test"

        ctx = {"redis": mock_redis}
        outcome = await refresh_rate_limit_cache(ctx)

    assert outcome["refreshed"] == 0
    mock_redis.set.assert_not_called()
