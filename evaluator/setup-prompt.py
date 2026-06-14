"""
Registers the evaluator judge system prompt in Lexio's prompt store.

Usage:
    LEXIO_API_KEY=<key> SUPABASE_URL=<url> SUPABASE_SERVICE_KEY=<key> python evaluator/setup-prompt.py

The prompt is stored under slug 'evaluator-criterion-judge' and fetched
by score-outputs at runtime, making it editable via the Lexio UI without
redeploying the edge function.
"""
import os
import sys
import httpx
from lexio import LexioClient

SLUG = "evaluator-criterion-judge"
NAME = "Evaluator: Criterion Judge"
SYSTEM_PROMPT = (
    "You are an impartial evaluator scoring a language model output on a single criterion.\n"
    "First write exactly two sentences explaining your reasoning. Then output a JSON object on the final line.\n"
    "Return the JSON object last, with no text after it.\n\n"
    'Required JSON format:\n{"score": <integer 1-5>, "max": 5, "reasoning": "<your two sentences combined into one>"}'
)

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")
LEXIO_API_KEY = os.environ.get("LEXIO_API_KEY", "")
LEXIO_BASE_URL = os.environ.get("LEXIO_BASE_URL", "https://api.lexio.dev/functions/v1")


def _supabase_headers() -> dict:
    return {
        "apikey": SUPABASE_SERVICE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_KEY}",
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }


def _rest(path: str) -> str:
    return f"{SUPABASE_URL}/rest/v1{path}"


def main() -> None:
    if not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        sys.exit("SUPABASE_URL and SUPABASE_SERVICE_KEY are required")
    if not LEXIO_API_KEY:
        sys.exit("LEXIO_API_KEY is required")

    with httpx.Client(timeout=30) as http:
        # Resolve the first org via service role
        orgs_res = http.get(
            _rest("/private.organisations?select=id&limit=1"),
            headers=_supabase_headers(),
        )
        orgs_res.raise_for_status()
        orgs = orgs_res.json()
        if not orgs:
            sys.exit("No organisations found")
        org_id = orgs[0]["id"]

        # Check if prompt already exists
        existing_res = http.get(
            _rest(f"/private.prompts?organisation_id=eq.{org_id}&slug=eq.{SLUG}&select=id"),
            headers=_supabase_headers(),
        )
        existing_res.raise_for_status()
        existing = existing_res.json()

        if existing:
            prompt_id = existing[0]["id"]
            print(f"Prompt '{SLUG}' already exists (id={prompt_id}), skipping creation.")
        else:
            create_res = http.post(
                _rest("/private.prompts"),
                headers=_supabase_headers(),
                json={
                    "organisation_id": org_id,
                    "slug": SLUG,
                    "name": NAME,
                    "description": "System prompt used by the self-hosted Ollama judge in score-outputs.",
                },
            )
            create_res.raise_for_status()
            prompt_id = create_res.json()[0]["id"]
            print(f"Created prompt '{SLUG}' (id={prompt_id})")

        # Upsert stable version with the system prompt as the user_prompt_template
        version_res = http.get(
            _rest(f"/private.prompt_versions?prompt_id=eq.{prompt_id}&is_stable=eq.true&select=id"),
            headers=_supabase_headers(),
        )
        version_res.raise_for_status()
        versions = version_res.json()

        if versions:
            version_id = versions[0]["id"]
            http.patch(
                _rest(f"/private.prompt_versions?id=eq.{version_id}"),
                headers={**_supabase_headers(), "Prefer": "return=minimal"},
                json={"user_prompt_template": SYSTEM_PROMPT},
            ).raise_for_status()
            print(f"Updated existing stable version (id={version_id})")
        else:
            v_res = http.post(
                _rest("/private.prompt_versions"),
                headers=_supabase_headers(),
                json={
                    "prompt_id": prompt_id,
                    "version_number": 1,
                    "user_prompt_template": SYSTEM_PROMPT,
                    "is_stable": True,
                    "label": "stable",
                },
            )
            v_res.raise_for_status()
            version_id = v_res.json()[0]["id"]
            print(f"Created stable version (id={version_id})")

    # Verify via SDK
    client = LexioClient(api_key=LEXIO_API_KEY, base_url=LEXIO_BASE_URL)
    try:
        result = client.get_prompt(SLUG)
        print(f"SDK verification OK: slug={result.slug} version={result.version}")
    except Exception as e:
        print(f"SDK verification failed (prompt may be in different org): {e}")
    finally:
        client.close()


if __name__ == "__main__":
    main()
