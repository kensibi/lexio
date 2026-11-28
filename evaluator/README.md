# evaluator/ — Bruno API collection

This folder holds a [Bruno](https://www.usebruno.com/) collection named **Lexio Evaluator** for exercising the Lexio API by hand. It contains no running service: the earlier self-hosted Ollama judge and its documentation were removed. In production the LLM judge is called by the backend's `score_outputs` job through the Vercel AI Gateway.

Open `evaluator/bruno` as a collection in Bruno.

| Folder | What it contains |
|---|---|
| `bruno/01…06-*.bru` | Early judge experiments. They call a judge model (DeepSeek) directly with prompts for single-criterion scoring, low-quality outputs, reference answers and multi-criterion scoring. They do not go through Lexio. |
| `bruno/dashboard/` | 14 requests against `/dashboard/*` (prompts, versions, promote, suggestions, feedback, delete/restore). Authenticated with a Supabase session JWT. |
| `bruno/sdk/` | 13 requests against `/sdk/*` (fetch/list prompts, create and poll comparisons, quota) plus timing helpers (`11` creates 50 prompts, `12` reads prompts 100×, `13` cleans up). Authenticated with an API key. |
| `setup-prompt.py` | Helper script for seeding a prompt. |

Collection variables you must supply: `base_url` (for example `https://api.lexio.studio` or `http://localhost:8000`), `sdk_api_key` (an `lx_live_...` key with write scope), `jwt_token` (a Supabase session access token), `deepseek_api_key` (only for the direct judge requests), and the ids filled in as you go (`prompt_id`, `comparison_id`, `suggestion_id`). Never commit real keys; Bruno stores variables outside the repo.

Some requests may be out of date with the current API (for example the dashboard `suggestions` endpoints and request bodies). The authoritative endpoint list is in the [root README](../README.md#rest-api) and `backend/app/routes/`.
