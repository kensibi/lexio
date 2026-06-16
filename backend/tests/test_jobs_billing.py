"""Tests for app/jobs/billing.py — reconcile_billing and cleanup_retention."""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import pytest


def _mock_db():
    """Return a MagicMock that chains Supabase-style fluent calls."""
    m = MagicMock()
    m.schema.return_value = m
    m.from_.return_value = m
    m.select.return_value = m
    m.eq.return_value = m
    m.not_.return_value = m
    m.is_.return_value = m
    m.in_.return_value = m
    m.lt.return_value = m
    m.not_.is_.return_value = m
    m.update.return_value = m
    m.insert.return_value = m
    result = MagicMock()
    result.data = []
    m.execute.return_value = result
    return m


# ---------------------------------------------------------------------------
# reconcile_billing
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_reconcile_billing_no_orgs():
    """If there are no orgs with subscription items, return orgs_checked=0."""
    from app.jobs.billing import reconcile_billing

    mock_db = _mock_db()
    mock_db.execute.return_value.data = []  # empty orgs list

    with patch("app.jobs.billing._supabase", return_value=mock_db), \
         patch("app.jobs.billing.stripe") as mock_stripe, \
         patch("app.jobs.billing.get_settings") as mock_settings:
        mock_settings.return_value.STRIPE_SECRET_KEY = "sk_test_fake"
        result = await reconcile_billing({})

    assert result["orgs_checked"] == 0
    assert result["flagged"] == []


@pytest.mark.asyncio
async def test_reconcile_billing_within_threshold():
    """Orgs within the 5% mismatch threshold should not be flagged."""
    from app.jobs.billing import reconcile_billing

    mock_db = _mock_db()

    orgs = [{"id": "org-1", "stripe_customer_id": "cus_1", "stripe_subscription_item_id": "si_1"}]

    execute_results = iter([
        MagicMock(data=orgs),           # first .execute() → orgs query
        MagicMock(data=[{"overage_tokens": 1_000_000}]),  # ledger query for org-1
    ])
    mock_db.execute.side_effect = lambda: next(execute_results)

    mock_stripe_si = {"quantity": 1}  # 1 unit * 1M = 1M tokens (matches exactly)

    with patch("app.jobs.billing._supabase", return_value=mock_db), \
         patch("app.jobs.billing.stripe") as mock_stripe, \
         patch("app.jobs.billing.get_settings") as mock_settings:
        mock_settings.return_value.STRIPE_SECRET_KEY = "sk_test_fake"
        mock_stripe.SubscriptionItem.retrieve.return_value = mock_stripe_si

        result = await reconcile_billing({})

    assert result["orgs_checked"] == 1
    assert result["flagged"] == []


@pytest.mark.asyncio
async def test_reconcile_billing_flags_mismatch():
    """Orgs with > 5% mismatch should be flagged."""
    from app.jobs.billing import reconcile_billing

    mock_db = _mock_db()

    orgs = [{"id": "org-2", "stripe_customer_id": "cus_2", "stripe_subscription_item_id": "si_2"}]

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        if call_count[0] == 1:
            r = MagicMock()
            r.data = orgs
            return r
        elif call_count[0] == 2:
            r = MagicMock()
            r.data = [{"overage_tokens": 2_000_000}]
            return r
        else:
            r = MagicMock()
            r.data = None
            return r

    mock_db.execute.side_effect = execute_side

    # Stripe reports 0 tokens → 100% mismatch
    mock_stripe_si = {"quantity": 0}

    with patch("app.jobs.billing._supabase", return_value=mock_db), \
         patch("app.jobs.billing.stripe") as mock_stripe, \
         patch("app.jobs.billing.get_settings") as mock_settings:
        mock_settings.return_value.STRIPE_SECRET_KEY = "sk_test_fake"
        mock_stripe.SubscriptionItem.retrieve.return_value = mock_stripe_si

        result = await reconcile_billing({})

    assert result["orgs_checked"] == 1
    assert "org-2" in result["flagged"]


@pytest.mark.asyncio
async def test_reconcile_billing_stripe_error_is_ignored():
    """If Stripe raises an exception for an org, it should be silently ignored."""
    from app.jobs.billing import reconcile_billing

    mock_db = _mock_db()

    orgs = [{"id": "org-3", "stripe_customer_id": "cus_3", "stripe_subscription_item_id": "si_3"}]

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        if call_count[0] == 1:
            r = MagicMock()
            r.data = orgs
            return r
        else:
            r = MagicMock()
            r.data = [{"overage_tokens": 1_000_000}]
            return r

    mock_db.execute.side_effect = execute_side

    with patch("app.jobs.billing._supabase", return_value=mock_db), \
         patch("app.jobs.billing.stripe") as mock_stripe, \
         patch("app.jobs.billing.get_settings") as mock_settings:
        mock_settings.return_value.STRIPE_SECRET_KEY = "sk_test_fake"
        mock_stripe.SubscriptionItem.retrieve.side_effect = Exception("Stripe API down")

        result = await reconcile_billing({})

    assert result["orgs_checked"] == 1
    assert result["flagged"] == []


# ---------------------------------------------------------------------------
# cleanup_retention
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_cleanup_retention_no_orgs():
    """With no orgs, cleanup_retention returns nulled=0."""
    from app.jobs.billing import cleanup_retention

    mock_db = _mock_db()
    mock_db.execute.return_value.data = []

    with patch("app.jobs.billing._supabase", return_value=mock_db):
        result = await cleanup_retention({})

    assert result["nulled"] == 0


@pytest.mark.asyncio
async def test_cleanup_retention_skips_org_with_no_comparisons():
    """If an org has no comparisons, nulled count stays 0."""
    from app.jobs.billing import cleanup_retention

    mock_db = _mock_db()

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        if call_count[0] == 1:
            r = MagicMock()
            r.data = [{"id": "org-a", "retention_days": 30}]
            return r
        else:
            r = MagicMock()
            r.data = []  # no comparisons
            return r

    mock_db.execute.side_effect = execute_side

    with patch("app.jobs.billing._supabase", return_value=mock_db):
        result = await cleanup_retention({})

    assert result["nulled"] == 0


@pytest.mark.asyncio
async def test_cleanup_retention_nulls_old_results():
    """Comparisons with results older than retention_days get output_text nulled."""
    from app.jobs.billing import cleanup_retention

    mock_db = _mock_db()

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        if call_count[0] == 1:
            # orgs
            r = MagicMock()
            r.data = [{"id": "org-b", "retention_days": 90}]
            return r
        elif call_count[0] == 2:
            # comparison_ids
            r = MagicMock()
            r.data = [{"id": "cmp-1"}, {"id": "cmp-2"}]
            return r
        else:
            # results that were nulled
            r = MagicMock()
            r.data = [{"id": "res-1"}, {"id": "res-2"}]
            return r

    mock_db.execute.side_effect = execute_side

    with patch("app.jobs.billing._supabase", return_value=mock_db):
        result = await cleanup_retention({})

    assert result["nulled"] == 2
