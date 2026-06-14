# Free-Tier UI Mode

Date: 2026-06-14

Lexio is temporarily presented as a free-tier-only product in the frontend. Paid plan selection and Stripe portal upgrade entry points are disabled or removed from the UI.

All product surfaces remain visible in the frontend, including BYOK provider keys, API keys, team management, prompt library, comparisons, usage, and eval scoring. The only product constraint communicated in the UI is limited prompt evaluation/model invocation usage on the free tier.

This change is UI-only. Backend entitlement, quota, billing, and provider-key enforcement logic are intentionally unchanged in this update.

Updated surfaces:
- Billing page now shows free-tier status and non-selectable future paid tiers.
- Sidebar no longer shows an Upgrade Plan call to action.
- API Keys no longer blocks key creation based on the old free-plan UI limit.
- Team settings no longer disables invites based on the free plan.
- Provider Keys no longer instructs users to upgrade for BYOK.
