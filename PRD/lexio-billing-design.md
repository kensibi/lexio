> **Status: not implemented (future plan).** Lexio currently runs a single free plan; paid plans and billing are intentionally disabled and the backend has no Stripe integration. Prices and limits below are proposals, not current behaviour. For what is actually enforced today see [`docs/known-limitations.md`](../docs/known-limitations.md).

# Lexio Pricing and Billing Model Design

## 1. Billing Philosophy
Lexio’s pricing model is heavily inspired by Supabase. The goal is to provide a generous free tier to reduce friction for solo developers and a predictable, frictionless upgrade path for teams and enterprises.

### Key Principles:
* **Generous Free Tier:** A fully functional tier that allows a developer to build and test a production-ready application without adding a credit card.
* **Frictionless Pro Upgrade:** The Pro tier ($25/month) is priced deliberately low enough to be a simple, unquestioned expense for individual developers or small startups.
* **Organization-Centric Team Tier:** The Team tier ($599/month) charges per-organization, not per-seat. Teams should not be penalized for adding additional members (up to 25 members included, $20/month per additional member).

---

## 2. Plan Details

| Plan | Price | Target Audience | Key Features |
|---|---|---|---|
| **Free** | $0 / month | Solo developers or hobbyists evaluating the platform. | Core API access, 5 comparisons/day, basic scoring, no credit card required. |
| **Pro** | $25 / month | Individual developers and small teams. Includes BYOK. | BYOK (Bring Your Own Key), 50 comparisons/day, advanced scoring, webhooks. |
| **Team** | $599 / month | Engineering teams up to 25 members ($20/mo per extra). | 200 comparisons/day, custom eval models, dedicated Slack support, 1-year history. |
| **Enterprise** | Custom | Large organizations requiring SSO and custom compliance. | Unlimited usage, dedicated infrastructure, MSA, custom rate limits. |

---

## 3. Usage-Based Overage (Pro & Team)

Lexio operates on a hybrid flat-rate + usage-based model.
* **Included Quota:** Each paid plan includes a generous monthly token allowance.
* **Overage Rate:** Usage beyond the included quota is billed at **$0.50 per 1 million tokens** (blended across all LLM providers).
* **Spend Caps:** Organizations can optionally toggle a "hard cap" setting. If enabled, requests will be blocked (returning HTTP 402) when the quota is hit, rather than incurring overage charges. 
* **Overage Calculation:** Token usage is aggregated hourly by the `check-quotas` Edge Function directly from PostgreSQL and reported incrementally to Stripe as metered usage using the `increment` action.

---

## 4. External Dependencies: Stripe Integration

Stripe is the sole external dependency for managing subscriptions, overages, and payment processing. Lexio intentionally offloads all billing UI and credit card storage to Stripe.

### 4.1. Edge Functions Handling Stripe

| Edge Function | Purpose |
|---|---|
| `create-billing-portal` | When a user clicks "Upgrade" or "Manage Subscription", this function creates a Stripe Customer (if one doesn't exist), generates a Stripe Checkout Session or Customer Portal URL, and redirects the user. |
| `check-quotas` | A cron job triggered by QStash every hour. It calculates the exact token usage consumed within that specific hour and calls `stripe.subscriptionItems.createUsageRecord({ action: 'increment' })` to report the incremental usage. |
| `handle-stripe-webhook` | An asynchronous webhook receiver that listens for critical Stripe events (e.g., `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`). It updates the `organisations` table in Postgres to reflect the current active plan and access limits. |

### 4.2. Free Tier Exception
No Stripe customer record is created for users on the Free tier. The application operates entirely without Stripe until the user explicitly initiates a plan upgrade.

---

## 5. Billing User Interface (Dashboard)

Lexio does not build custom payment forms. The billing UI is located at `/app/settings/billing` and consists of two main components:
1. **Usage Dashboard:** Displays current plan details, usage metrics with progress bars (e.g., Token Quota, Active Webhooks), and estimated overage costs.
2. **Stripe Portal Redirect:** All plan upgrades, downgrades, invoice history viewing, and payment method updates happen via the hosted Stripe Customer Portal. Users are redirected there via the `create-billing-portal` endpoint.

Note: the `billing_hourly_ledger` in Postgres remains the durable, auditable source of truth for metered usage and Stripe idempotency. Any fast enforcement or per-request counters (per-minute / per-day) may be implemented in a fast cache such as Upstash Redis, but all Stripe reporting and reconciliation write to Postgres-backed ledgers.
