"""ARQ jobs: refresh_model_configs, refresh_rate_limit_cache, bust_rate_limit_cache."""
from __future__ import annotations

import json

import redis.asyncio as aioredis
from supabase import create_client

from app.config import get_settings

PLAN_DEFAULTS: dict[str, dict] = {
    "free": {
        "apiRequestsPerMinute": 10,
        "apiRequestsPerDay": 100,
        "monthlyTokenLimit": 1_000_000,
        "concurrentComparisons": 1,
        "platformInvocationsPerMonth": 50,
    },
    "pro": {
        "apiRequestsPerMinute": 60,
        "apiRequestsPerDay": 5000,
        "monthlyTokenLimit": 50_000_000,
        "concurrentComparisons": 5,
        "platformInvocationsPerMonth": 5000,
    },
    "enterprise": {
        "apiRequestsPerMinute": 600,
        "apiRequestsPerDay": 100_000,
        "monthlyTokenLimit": 500_000_000,
        "concurrentComparisons": 50,
        "platformInvocationsPerMonth": 100_000,
    },
}


def _supabase():
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


async def _get_redis() -> aioredis.Redis:
    settings = get_settings()
    return aioredis.from_url(settings.REDIS_URL, decode_responses=True)


async def refresh_model_configs(ctx: dict) -> dict:
    """Fetch active model configs from DB and cache in Redis."""
    settings = get_settings()
    db = _supabase()

    mc_res = (
        db.schema("private")
        .from_("model_configurations")
        .select("*")
        .eq("is_active", True)
        .execute()
    )
    models = mc_res.data or []

    redis_client = ctx.get("redis") or await _get_redis()
    env = settings.ENVIRONMENT
    await redis_client.set(
        f"lx:{env}:models:active",
        json.dumps(models),
        ex=86400,
    )

    return {"cached": len(models), "environment": env}


async def refresh_rate_limit_cache(ctx: dict, org_id: str | None = None) -> dict:
    """Cache rate limit config for one or all orgs."""
    settings = get_settings()
    db = _supabase()
    env = settings.ENVIRONMENT

    if org_id:
        orgs_to_refresh = [org_id]
    else:
        orgs_res = db.schema("private").from_("organisations").select("id").execute()
        orgs_to_refresh = [r["id"] for r in (orgs_res.data or [])]

    redis_client = ctx.get("redis") or await _get_redis()
    refreshed = 0

    for oid in orgs_to_refresh:
        org_res = (
            db.schema("private")
            .from_("organisations")
            .select(
                "plan, monthly_token_limit, platform_invocations_per_month, "
                "rate_limit_overrides(api_requests_per_minute, monthly_token_limit)"
            )
            .eq("id", oid)
            .single()
            .execute()
        )
        org = org_res.data
        if not org:
            continue

        plan = org.get("plan") or "free"
        defaults = PLAN_DEFAULTS.get(plan, PLAN_DEFAULTS["free"])
        override = org.get("rate_limit_overrides") or {}
        if isinstance(override, list):
            override = override[0] if override else {}

        limits = {
            "plan": plan,
            "apiRequestsPerMinute": override.get("api_requests_per_minute") or defaults["apiRequestsPerMinute"],
            "apiRequestsPerDay": defaults["apiRequestsPerDay"],
            "monthlyTokenLimit": override.get("monthly_token_limit") or org.get("monthly_token_limit") or defaults["monthlyTokenLimit"],
            "concurrentComparisons": defaults["concurrentComparisons"],
            "platformInvocationsPerMonth": org.get("platform_invocations_per_month") or defaults["platformInvocationsPerMonth"],
        }

        await redis_client.set(f"lx:{env}:limits:{oid}", json.dumps(limits), ex=330)
        refreshed += 1

    return {"refreshed": refreshed}


async def bust_rate_limit_cache(ctx: dict, org_id: str) -> dict:
    """Delete cached rate limits for an org."""
    settings = get_settings()
    env = settings.ENVIRONMENT
    redis_client = ctx.get("redis") or await _get_redis()
    await redis_client.delete(f"lx:{env}:limits:{org_id}")
    return {"busted": True, "org_id": org_id}
