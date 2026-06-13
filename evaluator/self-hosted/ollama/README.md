# Lexio Self-Hosted Judge Endpoint

This package runs an Ollama-backed judge model behind Ollama's OpenAI-compatible API:

```text
POST /v1/chat/completions
```

It is intended for the Lexio `phi35-eval-v1` model configuration, which expects:

- `request_format = openai_chat`
- `response_output_path = choices.0.message.content`
- `response_input_tokens_path = usage.prompt_tokens`
- `response_output_tokens_path = usage.completion_tokens`

## Local Run

```bash
cd evaluator/self-hosted/ollama
docker compose up --build
```

Default model:

```text
phi3.5
```

Override it with:

```bash
OLLAMA_MODEL=qwen2.5:7b docker compose up --build
```

Smoke test:

```bash
./smoke-test.sh http://localhost:11434 phi3.5
```

Expected result: a JSON response containing `choices[0].message.content`.

## Production Run

Build and run the container:

```bash
docker build -t lexio-judge:ollama .
docker run -p 11434:11434 -e OLLAMA_MODEL=phi3.5 lexio-judge:ollama
```

Expose the service over HTTPS before using it from Supabase Edge Functions. Do not point production Lexio config at `localhost`.

## Fly.io Template

`fly.toml` is included as a starting point. Update:

- `app`
- region
- VM size, selected with `fly scale vm ...` for your account and hardware target
- secrets or auth proxy, if used

Then deploy:

```bash
fly launch --no-deploy
fly scale vm <cpu-or-gpu-size>
fly deploy
```

For the first production smoke test, a CPU VM is acceptable because evaluator scoring is asynchronous. Move to a GPU VM after endpoint behavior is verified.

## Lexio Configuration

After the endpoint is reachable, update the model configuration:

```sql
UPDATE private.model_configurations
SET invocation_url = 'https://YOUR-JUDGE-HOST/v1/chat/completions'
WHERE model_id = 'phi35-eval-v1';
```

Set the default judge:

```bash
supabase secrets set DEFAULT_EVAL_MODEL_ID=phi35-eval-v1
```

If the endpoint is protected by bearer auth:

```bash
supabase secrets set SELF_HOSTED_JUDGE_API_KEY=...
```

If the endpoint is not protected, leave `SELF_HOSTED_JUDGE_API_KEY` unset.

## Readiness Checklist

- `/api/tags` returns 200 from the public endpoint.
- `/v1/chat/completions` returns OpenAI-compatible `choices`.
- The selected model is already pulled before Lexio traffic hits the endpoint.
- Supabase Edge can reach the endpoint over HTTPS.
- `DEFAULT_EVAL_MODEL_ID=phi35-eval-v1` is set.
- `private.model_configurations.invocation_url` points at the HTTPS endpoint.
