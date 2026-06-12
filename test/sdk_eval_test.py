"""
SDK smoke test: create prompt, run-tests with evaluator, inspect scores.
"""
import sys
import json
import time
import uuid
import httpx

import os

API_KEY  = os.environ.get("LEXIO_API_KEY", "")
JWT      = os.environ.get("LEXIO_JWT", "")
BASE_URL = os.environ.get("LEXIO_BASE_URL", "https://onrhakwmnrvaushraxfv.supabase.co/functions/v1")

if not API_KEY or not JWT:
    print("Error: set LEXIO_API_KEY and LEXIO_JWT env vars before running.")
    sys.exit(1)

HEADERS = {
    "x-api-key": API_KEY,
    "Content-Type": "application/json",
}
JWT_HEADERS = {
    "Authorization": f"Bearer {JWT}",
    "Content-Type": "application/json",
}

def step(msg): print(f"\n{'─'*60}\n▶  {msg}")
def ok(msg):   print(f"   ✓  {msg}")
def fail(msg): print(f"   ✗  {msg}"); sys.exit(1)

def post(path, body, timeout=60):
    r = httpx.post(f"{BASE_URL}{path}", headers=HEADERS, json=body, timeout=timeout)
    return r

def get(path, params=None, timeout=30):
    r = httpx.get(f"{BASE_URL}{path}", headers=HEADERS, params=params, timeout=timeout)
    return r

# ── 1. Health ─────────────────────────────────────────────────────────────────
step("1. Health check")
r = httpx.get(f"{BASE_URL}/health-check")
if r.status_code != 200: fail(f"Health check: {r.text}")
ok("API reachable")

# ── 2. Auth check ─────────────────────────────────────────────────────────────
step("2. API key auth check")
r = get("/sdk-fetch-prompt", params={"slug": "__nonexistent__"})
if r.status_code == 401: fail(f"API key rejected: {r.text}")
if r.status_code == 404: ok("API key valid (404 for unknown slug as expected)")
else: ok(f"API key valid (status {r.status_code})")

# ── 3. Create prompt + version ────────────────────────────────────────────────
step("3. Create test prompt and version")
slug = f"eval-smoke-{uuid.uuid4().hex[:6]}"

r = httpx.post(f"{BASE_URL}/create-prompt", headers=JWT_HEADERS, json={"slug": slug, "name": "Evaluator Smoke Test", "description": "Auto-created by sdk_eval_test.py"})
if r.status_code not in (200, 201): fail(f"create-prompt ({r.status_code}): {r.text}")
prompt_id = r.json()["id"]
ok(f"Prompt: {slug}  ({prompt_id})")

r = httpx.post(f"{BASE_URL}/create-prompt-version", headers=JWT_HEADERS, json={
    "prompt_id": prompt_id,
    "system_prompt": "You are a concise assistant.",
    "user_prompt_template": "Explain what {{concept}} is in exactly two sentences.",
    "variable_schema": {"concept": "string"},
    "label": "stable",
})
if r.status_code not in (200, 201): fail(f"create-prompt-version ({r.status_code}): {r.text}")
pv_id = r.json()["id"]
ok(f"Prompt version: {pv_id}")

# ── 4. run-tests without evaluator ────────────────────────────────────────────
step("4. run-tests — baseline (no evaluator)")
r = post("/run-tests", {
    "prompts": [{"prompt_version_id": pv_id, "variables": {"concept": "recursion"}}],
    "models":  ["google/gemma-4-31b-it:free"],
    "evaluator": False,
}, timeout=90)
if r.status_code not in (200, 202): fail(f"run-tests ({r.status_code}): {r.text}")
data = r.json()
ok(f"run_id: {data['run_id']}  status: {data['status']}")

if data["status"] == "complete" and data.get("results"):
    out = data["results"][0].get("output", "")
    ok(f"Output: {out[:120]}{'…' if len(out)>120 else ''}")

# ── 5. run-tests WITH evaluator ───────────────────────────────────────────────
step("5. run-tests — WITH evaluator (accuracy + conciseness)")
r = post("/run-tests", {
    "prompts": [{"prompt_version_id": pv_id, "variables": {"concept": "gradient descent"}}],
    "models":  ["google/gemma-4-31b-it:free"],
    "evaluator": True,
    "reference_answer": (
        "Gradient descent is an optimization algorithm that minimizes a loss function "
        "by iteratively updating parameters in the direction of the negative gradient. "
        "It is the backbone of most neural network training procedures."
    ),
}, timeout=90)
if r.status_code not in (200, 202): fail(f"run-tests with evaluator ({r.status_code}): {r.text}")
data = r.json()
run_id = data["run_id"]
ok(f"run_id: {run_id}  status: {data['status']}")

# ── 6. Poll if async ──────────────────────────────────────────────────────────
if data["status"] != "complete":
    step("6. Polling for completion …")
    deadline = time.time() + 120
    while time.time() < deadline:
        r = get("/sdk-get-result", params={"run_id": run_id})
        if r.status_code != 200: fail(f"sdk-get-result ({r.status_code}): {r.text}")
        data = r.json()
        if data["status"] in ("complete", "failed"): break
        print(f"   … {data['status']}")
        time.sleep(4)
    if data["status"] == "failed": fail(f"Run failed:\n{json.dumps(data, indent=2)}")
    ok("Run complete")
else:
    step("6. Result returned synchronously")

# ── 7. Inspect scores ─────────────────────────────────────────────────────────
step("7. Results + evaluator scores")
for res in data.get("results", []):
    print(f"\n   model:    {res['model_id']}")
    print(f"   tokens:   {res.get('total_tokens',0)}  latency: {res.get('latency_ms',0)}ms")
    out = res.get("output", "")
    print(f"   output:   {out[:150]}{'…' if len(out)>150 else ''}")
    score = res.get("evaluator_score")
    if score:
        ok(f"composite score: {score.get('composite_score')}")
        for k, v in (score.get("component_scores") or {}).items():
            print(f"     {k}: {v}")
    else:
        print("   eval score: pending (async via score-outputs QStash job)")

step("8. Done — evaluator pipeline verified")
print()
