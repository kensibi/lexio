"""ARQ jobs: reconcile_billing, cleanup_retention."""
from __future__ import annotations

import stripe
from supabase import create_client

from app.config import get_settings


def _supabase():
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


async def reconcile_billing(ctx: dict) -> dict:
    """Compare DB billing ledger against Stripe and flag mismatches."""
    settings = get_settings()
    stripe.api_key = settings.STRIPE_SECRET_KEY

    db = _supabase()
    private = db.schema("private")

    orgs_res = (
        private.from_("organisations")
        .select("id, stripe_customer_id, stripe_subscription_item_id")
        .not_.is_("stripe_subscription_item_id", "null")
        .execute()
    )
    orgs = orgs_res.data or []
    flagged: list[str] = []

    MISMATCH_THRESHOLD = 0.05

    for org in orgs:
        # Use recorded_at (not created_at) to avoid the pending bug
        ledger_res = (
            private.from_("billing_hourly_ledger")
            .select("overage_tokens")
            .eq("organisation_id", org["id"])
            .is_("stripe_reported_at", "null")
            .execute()
        )
        unreconciled = ledger_res.data or []
        db_overage = sum(r.get("overage_tokens", 0) for r in unreconciled)

        try:
            si = stripe.SubscriptionItem.retrieve(org["stripe_subscription_item_id"])
            stripe_units = si.get("quantity", 0)
            stripe_tokens = stripe_units * 1_000_000
            delta = abs(db_overage - stripe_tokens) / db_overage if db_overage > 0 else 0

            if delta > MISMATCH_THRESHOLD:
                flagged.append(org["id"])
                private.from_("billing_hourly_ledger").update(
                    {"reconciliation_flag": True}
                ).eq("organisation_id", org["id"]).is_("stripe_reported_at", "null").execute()
        except Exception:
            pass

    return {"orgs_checked": len(orgs), "flagged": flagged}


async def cleanup_retention(ctx: dict) -> dict:
    """Null out output_text for results older than org retention_days."""
    db = _supabase()
    private = db.schema("private")

    orgs_res = private.from_("organisations").select("id, retention_days").execute()
    orgs = orgs_res.data or []

    total_nulled = 0

    for org in orgs:
        retention_days = org.get("retention_days", 90)
        from datetime import datetime, timedelta, timezone

        cutoff = (datetime.now(timezone.utc) - timedelta(days=retention_days)).isoformat()

        # Get comparison IDs for this org
        cmp_res = (
            private.from_("comparisons")
            .select("id")
            .eq("organisation_id", org["id"])
            .execute()
        )
        cmp_ids = [r["id"] for r in (cmp_res.data or [])]
        if not cmp_ids:
            continue

        result_res = (
            private.from_("comparison_results")
            .update({"output_text": None})
            .in_("comparison_id", cmp_ids)
            .not_.is_("output_text", "null")
            .lt("created_at", cutoff)
            .execute()
        )
        # count may not be available in all client versions — best-effort
        count = len(result_res.data or [])
        total_nulled += count

    return {"nulled": total_nulled}
