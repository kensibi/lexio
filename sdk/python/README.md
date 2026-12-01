# Lexio Python SDK

Official Python SDK for [Lexio](https://lexio.studio): governed prompt delivery, multi-model comparison and LLM-as-judge scoring.

Current version: **1.1.0** · Python **3.11+** · dependencies: `httpx`, `click`

## Installation

```bash
pip install lexio-sdk
```

## Authentication

Create an API key in the dashboard (Settings → API Keys) and either pass it or set `LEXIO_API_KEY`:

```python
from lexio import LexioClient

client = LexioClient()                       # reads LEXIO_API_KEY
client = LexioClient(api_key="lx_live_...")  # or explicit
```

Keys carry `read` and/or `write` scopes. Fetching prompts needs only `read`; starting comparisons and test runs needs `write`.

## Fetch a prompt

```python
prompt = client.get_prompt("my-prompt", variables={"topic": "AI"})
print(prompt.text, prompt.version, prompt.tag)
```

`get_prompt(slug, *, tag=None, version=None, variables=None)` returns the **stable** version by default. Pass `tag="staging"` (a named label) or `version=3` to fetch another one; an unknown tag or version raises `LexioPromptNotFoundError`. Missing variables raise `LexioVariableInterpolationError`.

```python
client = LexioClient(cache=True, cache_max_age=60)  # in-memory stale-while-revalidate cache, off by default
page = client.list_prompts(tags=["support"], page=1, page_size=20)
```

## Run a comparison

Comparisons run with **your own provider keys**, saved once in the dashboard (Settings → Provider Keys). Supported providers: Anthropic, OpenAI, Google, Groq, DeepSeek. Models currently configured in Lexio:

| Provider | Model ids |
|---|---|
| Anthropic | `claude-haiku-4-5-20251001` |
| DeepSeek | `deepseek-chat`, `deepseek-reasoner` |
| Groq | `openai/gpt-oss-20b`, `openai/gpt-oss-120b` |

`submit_comparison` starts a comparison for one prompt version and returns immediately; poll for the result:

```python
resp = client.submit_comparison(
    "<prompt_version_id>",                       # see note below on where to get this id
    {"name": "Alice"},                           # variables
    ["openai/gpt-oss-20b", "openai/gpt-oss-120b"],
)
result = client.wait_for_result(resp.comparison_id)   # pending -> running -> complete | failed
for r in result.results:
    print(r.model_id, r.output, r.estimated_cost_usd, r.error_message)
```

Pass `eval_criteria` to have each output scored by the LLM judge; **without it no scoring happens**. Each criterion is scored 1-5 with written reasoning, available as `r.evaluator_score` once the (asynchronous) scoring job finishes, so poll again if it is `None`:

```python
resp = client.submit_comparison(
    "<prompt_version_id>",
    {"name": "Alice"},
    ["openai/gpt-oss-20b", "openai/gpt-oss-120b"],
    eval_criteria=[
        {"name": "Friendliness", "description": "Warm greeting", "weight": 2.0},
        {"name": "Brevity"},
    ],
)
```

A comparison is `failed` when every model fails (for example no key saved for that model's provider); each result's `error_message` says why.

**Where to get `prompt_version_id`:** `PromptResult` from `get_prompt` does not include it. Read it from the REST response: `GET /sdk/prompts?slug=my-prompt` returns `version_id`, plus `version_number` and `label`.

## Test runs (`run_tests`)

`run_tests(RunTestsConfig(prompts=[PromptEntry(slug=...)], models=[...], evaluator=True))` runs several prompts across several models (runs above 4 prompt × model invocations are queued; the explicit async flag is currently ignored by the API, see [`docs/known-limitations.md`](../../docs/known-limitations.md)). **Known issue:** the SDK reads the result from the comparison endpoint using the run id and expects a top-level `results` list, which the test-run endpoints do not return, so `run_tests` and `wait_for_result(run_id)` do not currently return usable results. Use `submit_comparison` above until this is fixed. See [`docs/known-limitations.md`](../../docs/known-limitations.md).

## BYOK keys at call time

```python
client = LexioClient(byok_keys={"anthropic": "sk-ant-..."})
```

Inline keys are used in memory for synchronous runs only (at most 4 prompt × model invocations). An asynchronous run that would use an inline key is **rejected with HTTP 400** (raised as the normal API error); for those, save the key in the dashboard (Settings → Provider Keys). A client-level `byok_keys` is sent with every `run_tests` call, so to use a saved key on a run with more than 4 invocations, use a client created without inline keys; before this change such runs silently used the saved key instead. Inline keys for providers the run does not use are ignored.

## Async client

```python
from lexio import AsyncLexioClient

async with AsyncLexioClient() as client:
    prompt = await client.get_prompt("my-prompt")
    resp = await client.submit_comparison("<prompt_version_id>", {}, ["openai/gpt-oss-20b"])
    result = await client.wait_for_result(resp.comparison_id)
```

## Promote and roll back

Make a version live from a pipeline. The API key needs the **`promote`** scope (it can be limited to specific prompts). Guide with a GitHub Actions example and webhooks: [`docs/ci-promotion.md`](../../docs/ci-promotion.md).

```python
# Make version 7 live, but only if version 6 is live right now (otherwise LexioConflictError).
result = client.promote("greeting", version=7, expect_current_version=6)
result.changed, result.from_version, result.to_version, result.request_id

client.promote("greeting", version=7, dry_run=True)      # validate without changing anything
client.rollback("greeting")                               # back to the version live before the last promotion
client.rollback("greeting", to_version=5)                 # or a specific one
history = client.list_promotions("greeting", limit=20)    # newest first
```

`AsyncLexioClient` has the same three methods. Every call carries an `Idempotency-Key` (generated, or pass `idempotency_key=`) that the SDK's own retries reuse, so a repeated call promotes once; promoting the version that is already live succeeds with `changed=False`. `LexioConflictError` has `.code` (`stale_expected_version` or `no_rollback_target`) and `.current_version`.

## Quota

```python
status = client.get_quota_status()   # plan, remaining_tokens, reset_at, ...
runs = client.list_comparisons(prompt_slug="my-prompt", limit=20)
```

## Command line

Installing the package adds a `lexio` command:

```bash
lexio login                       # saves your API key locally
lexio status                      # plan and quota
lexio get-prompt my-prompt --var topic=AI [--tag staging | --version 3] [--json]
lexio list-prompts [--tag support] [--json]
lexio run-tests --prompt my-prompt --model openai/gpt-oss-20b [--evaluator] [--async --wait]   # see the run_tests known issue above
lexio get-result <comparison_id>
lexio list-comparisons [--prompt my-prompt] [--limit 20]
lexio promote my-prompt --version 7 [--expect 6] [--dry-run] [--idempotency-key K] [--json]
lexio rollback my-prompt [--to 5] [--expect 7] [--dry-run] [--json]
```

`promote` and `rollback` exit `0` on success (including "already live"), `1` on error, `2` on a usage error and `3` on a conflict (a stale `--expect`, or nothing to roll back to). `LEXIO_BASE_URL` points the CLI at another deployment.

## Errors

All errors derive from `LexioError`:

| Exception | When |
|---|---|
| `LexioAuthenticationError` | 401: missing, invalid or revoked API key |
| `LexioQuotaExceededError` | 402: monthly quota used up |
| `LexioEntitlementError` | 403: the key lacks a required scope or the plan does not allow it |
| `LexioPromptNotFoundError` | 404: unknown slug, label/tag or version |
| `LexioConflictError` | 409: `stale_expected_version` (with `current_version`) or `no_rollback_target`; never retried |
| `LexioRateLimitError` | 429: retried automatically with backoff, raised after retries are exhausted |
| `LexioVariableInterpolationError` | a `{{variable}}` has no value |
| `LexioNetworkError` | transport failure or other non-2xx response |

## Notes

- Creating and editing prompts and versions is done in the dashboard or over the REST API; the Python client does not wrap those endpoints.
- See the repository [`sdk/README.md`](../README.md) for the cross-language reference and [`README.md`](../../README.md) for the REST API.

## License

MIT
