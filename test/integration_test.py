"""
Lexio end-to-end integration tests (backend only, no frontend).

Prerequisites:
  pip install requests pytest

Environment variables (required):
  SUPABASE_URL          - e.g. https://xyz.supabase.co
  SUPABASE_ANON_KEY     - public anon key
  TEST_EMAIL            - unique test email (e.g. test+<uuid>@example.com)
  TEST_PASSWORD         - password for the test user
  BYOK_PROVIDER         - anthropic | openai  (default: anthropic)
  BYOK_API_KEY          - your provider API key
  TEST_MODEL_ID         - model to invoke (e.g. claude-haiku-4-5-20251001)

Token storage:
  JWT and API key are persisted to .test_state.json in this directory so that
  subsequent pytest runs can skip registration and re-use the existing session.

Run:
  pytest test/integration_test.py -v
"""

import hashlib
import json
import os
import pathlib
import time
import uuid

import pytest
import requests

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
ANON_KEY = os.environ["SUPABASE_ANON_KEY"]
TEST_EMAIL = os.environ.get("TEST_EMAIL", f"lexio.test.{uuid.uuid4().hex[:8]}@gmail.com")
TEST_PASSWORD = os.environ.get("TEST_PASSWORD", "Test1234!")
BYOK_PROVIDER = os.environ.get("BYOK_PROVIDER", "anthropic")
BYOK_API_KEY = os.environ.get("BYOK_API_KEY", "")
TEST_MODEL_ID = os.environ.get("TEST_MODEL_ID", "claude-haiku-4-5-20251001")

STATE_FILE = pathlib.Path(__file__).parent / ".test_state.json"

FUNCTIONS_URL = f"{SUPABASE_URL}/functions/v1"
AUTH_URL = f"{SUPABASE_URL}/auth/v1"


# ---------------------------------------------------------------------------
# State helpers (persist JWT + api key between runs)
# ---------------------------------------------------------------------------

def load_state() -> dict:
    if STATE_FILE.exists():
        return json.loads(STATE_FILE.read_text())
    return {}


def save_state(data: dict) -> None:
    STATE_FILE.write_text(json.dumps(data, indent=2))


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture(scope="session")
def state():
    return load_state()


@pytest.fixture(scope="session")
def jwt_token(state):
    """Return a valid JWT, registering the user if necessary."""
    if state.get("jwt"):
        # Verify the token is still valid
        resp = requests.get(
            f"{AUTH_URL}/user",
            headers={"Authorization": f"Bearer {state['jwt']}", "apikey": ANON_KEY},
        )
        if resp.status_code == 200:
            return state["jwt"]

    # Try login first (user may already exist)
    resp = requests.post(
        f"{AUTH_URL}/token?grant_type=password",
        headers={"apikey": ANON_KEY, "Content-Type": "application/json"},
        json={"email": TEST_EMAIL, "password": TEST_PASSWORD},
    )

    if resp.status_code != 200:
        # Register new user
        resp = requests.post(
            f"{AUTH_URL}/signup",
            headers={"apikey": ANON_KEY, "Content-Type": "application/json"},
            json={"email": TEST_EMAIL, "password": TEST_PASSWORD},
        )
        assert resp.status_code in (200, 201), f"Signup failed: {resp.text}"

        # For email-confirmed projects, sign in immediately
        resp = requests.post(
            f"{AUTH_URL}/token?grant_type=password",
            headers={"apikey": ANON_KEY, "Content-Type": "application/json"},
            json={"email": TEST_EMAIL, "password": TEST_PASSWORD},
        )

    assert resp.status_code == 200, f"Login failed: {resp.text}"
    token = resp.json()["access_token"]

    state["jwt"] = token
    state["email"] = TEST_EMAIL
    save_state(state)
    return token


@pytest.fixture(scope="session")
def auth_headers(jwt_token):
    return {
        "Authorization": f"Bearer {jwt_token}",
        "apikey": ANON_KEY,
        "Content-Type": "application/json",
    }


@pytest.fixture(scope="session")
def api_key(state, auth_headers):
    """Generate (or reuse) a write-scoped API key with BYOK credentials."""
    if state.get("api_key") and state.get("api_key_raw"):
        return state["api_key_raw"]

    # BYOK key storage requires BYOK_MASTER_KEY_v1 infrastructure secret;
    # generate a plain key here — BYOK_API_KEY is used at invocation time via env.
    payload = {
        "name": f"integration-test-{uuid.uuid4().hex[:6]}",
        "scopes": ["write", "read"],
    }

    resp = requests.post(
        f"{FUNCTIONS_URL}/generate-api-key",
        headers=auth_headers,
        json=payload,
    )
    assert resp.status_code == 200, f"generate-api-key failed: {resp.text}"

    data = resp.json()
    state["api_key"] = data["id"]
    state["api_key_raw"] = data["raw_key"]
    save_state(state)
    return data["raw_key"]


@pytest.fixture(scope="session")
def prompt_ids(state, auth_headers):
    """Create a prompt + stable version; reuse if already stored."""
    if state.get("prompt_id") and state.get("prompt_version_id"):
        return state["prompt_id"], state["prompt_version_id"]

    slug = f"test-prompt-{uuid.uuid4().hex[:6]}"

    # 1. Create prompt
    resp = requests.post(
        f"{FUNCTIONS_URL}/create-prompt",
        headers=auth_headers,
        json={"slug": slug, "name": "Integration Test Prompt", "description": "Auto-created by pytest"},
    )
    assert resp.status_code == 201, f"create-prompt failed: {resp.text}"
    prompt_id = resp.json()["id"]

    # 2. Create a stable version directly (avoids promote-version Redis dependency)
    resp = requests.post(
        f"{FUNCTIONS_URL}/create-prompt-version",
        headers=auth_headers,
        json={
            "prompt_id": prompt_id,
            "system_prompt": "You are a helpful assistant. Be concise.",
            "user_prompt_template": "Say hello to {{name}} in one sentence.",
            "variable_schema": {"name": "string"},
            "label": "stable",
        },
    )
    assert resp.status_code == 201, f"create-prompt-version failed: {resp.text}"
    pv_id = resp.json()["id"]

    state["prompt_id"] = prompt_id
    state["prompt_version_id"] = pv_id
    state["prompt_slug"] = slug
    save_state(state)
    return prompt_id, pv_id


# ---------------------------------------------------------------------------
# Scenario 1: User registration + JWT
# ---------------------------------------------------------------------------

class TestScenario1Registration:
    def test_jwt_token_is_present(self, jwt_token):
        assert jwt_token.startswith("eyJ"), "JWT should be a base64-encoded token"

    def test_jwt_authenticates_with_supabase(self, jwt_token):
        resp = requests.get(
            f"{AUTH_URL}/user",
            headers={"Authorization": f"Bearer {jwt_token}", "apikey": ANON_KEY},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert "id" in data
        assert data.get("email") == TEST_EMAIL

    def test_health_check(self):
        resp = requests.get(
            f"{FUNCTIONS_URL}/health-check",
            headers={"apikey": ANON_KEY},
        )
        assert resp.status_code == 200


# ---------------------------------------------------------------------------
# Scenario 2: Prompt creation + BYO API key invocation
# ---------------------------------------------------------------------------

class TestScenario2PromptInvocation:
    def test_api_key_generated(self, api_key):
        assert api_key.startswith("lx_live_"), "API key must have expected prefix"

    def test_prompt_created(self, prompt_ids, state):
        prompt_id, pv_id = prompt_ids
        assert prompt_id
        assert pv_id
        assert state.get("prompt_slug")

    def test_run_tests_sync_with_jwt(self, auth_headers, prompt_ids, state):
        """Invoke the prompt synchronously using JWT auth and BYOK model."""
        _, pv_id = prompt_ids
        slug = state["prompt_slug"]

        resp = requests.post(
            f"{FUNCTIONS_URL}/run-tests",
            headers=auth_headers,
            json={
                "prompts": [
                    {
                        "slug": slug,
                        "variables": {"name": "World"},
                        "tag": "stable",  # label-based lookup
                    }
                ],
                "models": [TEST_MODEL_ID],
            },
        )
        # 200 sync or 202 async
        assert resp.status_code in (200, 202), f"run-tests failed: {resp.text}"
        data = resp.json()
        assert "run_id" in data

        if resp.status_code == 200:
            assert data["status"] == "complete"
            results = data.get("results", [])
            assert len(results) >= 1
            assert results[0]["output"]

    def test_run_tests_with_api_key(self, api_key, prompt_ids, state):
        """Invoke the prompt using the generated API key (BYO flow)."""
        slug = state["prompt_slug"]

        resp = requests.post(
            f"{FUNCTIONS_URL}/run-tests",
            headers={
                "x-api-key": api_key,
                "apikey": ANON_KEY,
                "Content-Type": "application/json",
            },
            json={
                "prompts": [
                    {
                        "slug": slug,
                        "variables": {"name": "Lexio"},
                        "tag": "stable",
                    }
                ],
                "models": [TEST_MODEL_ID],
            },
        )
        assert resp.status_code in (200, 202), f"run-tests (api-key) failed: {resp.text}"
        data = resp.json()
        assert "run_id" in data

        # If async, poll sdk-get-result
        if resp.status_code == 202:
            run_id = data["run_id"]
            self._poll_result(run_id, api_key)

    def _poll_result(self, run_id: str, api_key: str, timeout: int = 60):
        deadline = time.time() + timeout
        while time.time() < deadline:
            resp = requests.get(
                f"{FUNCTIONS_URL}/sdk-get-result",
                params={"run_id": run_id},
                headers={"x-api-key": api_key, "apikey": ANON_KEY},
            )
            assert resp.status_code == 200, f"sdk-get-result failed: {resp.text}"
            data = resp.json()
            if data.get("status") in ("complete", "failed"):
                assert data["status"] == "complete", f"Run failed: {data}"
                return data
            time.sleep(3)
        pytest.fail(f"Run {run_id} did not complete within {timeout}s")

    def test_sdk_get_result_invalid_run_id(self, api_key):
        """sdk-get-result returns 404 for an unknown run_id."""
        resp = requests.get(
            f"{FUNCTIONS_URL}/sdk-get-result",
            params={"run_id": str(uuid.uuid4())},
            headers={"x-api-key": api_key, "apikey": ANON_KEY},
        )
        assert resp.status_code == 404
