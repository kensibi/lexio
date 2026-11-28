# PRD

Original product requirement notes. They are **not** the source of truth for how Lexio works today.

| File | Status |
|---|---|
| `prompt-comparison-requirements.md` | Original requirements for comparison and suggestions; partly implemented (see the banner in the file). |
| `lexio-billing-design.md` | Future plan; billing is not implemented. |

The earlier design documents for the Supabase Edge Function architecture (edge function register, shared middleware spec, table design, overall design, SDK design, LLM-judge options, frontend visual analysis) were removed on 2026-11-28 because the system no longer works that way and they were misleading. They remain in git history.

Current documentation:

- [`../README.md`](../README.md): product, REST API, SDK quick start
- [`../docs/architecture.md`](../docs/architecture.md): how the system works
- [`../docs/operations.md`](../docs/operations.md): deploys, releases, monitoring, troubleshooting
- [`../docs/known-limitations.md`](../docs/known-limitations.md): current gaps
- [`../sdk/README.md`](../sdk/README.md): SDK reference
