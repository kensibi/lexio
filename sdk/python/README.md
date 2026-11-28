# Lexio Python SDK

Official Python SDK for [Lexio](https://lexio.dev) — LLM prompt management and evaluation.

## Installation

```bash
pip install lexio-sdk
```

## Quick start

```python
from lexio import LexioClient

client = LexioClient(api_key="lx_live_...")

# Fetch a prompt
prompt = client.get_prompt("my-prompt", variables={"topic": "AI"})
print(prompt.text)

# Run tests across models
from lexio.models import RunTestsConfig, PromptEntry

result = client.run_tests(RunTestsConfig(
    prompts=[PromptEntry(slug="my-prompt")],
    models=["openai/gpt-4o-mini", "anthropic/claude-3-haiku"],
))
for r in result.results:
    print(r.model_id, r.output)
```

## BYOK (Bring Your Own Key)

Pass your own provider API keys — they are used in-memory and never stored:

```python
client = LexioClient(api_key="lx_live_...", byok_keys={"openai": "sk-..."})
```

Or register keys permanently via the Lexio dashboard (Settings → Provider Keys).

## Async client

```python
from lexio import AsyncLexioClient

async with AsyncLexioClient(api_key="lx_live_...") as client:
    result = await client.run_tests(config)
```

## Scored comparisons

Pass `eval_criteria` to `submit_comparison` to have each model output scored by the LLM judge.
Without `eval_criteria`, no judge scoring happens.

```python
client.submit_comparison(
    "<prompt_version_id>",
    {"name": "Alice"},
    ["gpt-4o", "claude-sonnet-4"],
    eval_criteria=[
        {"name": "accuracy", "description": "Is the answer factually correct?", "weight": 2.0},
        {"name": "tone"},
    ],
)
```

The TypeScript SDK takes the same criteria as a fourth argument:
`client.submitComparison(versionId, vars, modelIds, [{ name: 'accuracy', weight: 2 }])`.

## Requirements

- Python 3.11+
- `httpx`

## License

MIT
