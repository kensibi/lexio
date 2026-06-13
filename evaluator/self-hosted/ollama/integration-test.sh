#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-${OLLAMA_BASE_URL:-http://localhost:11434}}"
MODEL="${2:-${OLLAMA_MODEL:-phi3.5}}"

PASS=0
FAIL=0

check() {
  local label="$1"
  local result="$2"
  if [ "$result" = "ok" ]; then
    echo "PASS: $label"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $label — $result"
    FAIL=$((FAIL + 1))
  fi
}

# Health check
health_status=$(curl -s -o /dev/null -w "%{http_code}" "${BASE_URL}/api/tags")
if [ "$health_status" = "200" ]; then
  check "/api/tags health" "ok"
else
  check "/api/tags health" "HTTP $health_status"
fi

# Evaluation prompt
SYSTEM_PROMPT='You are an impartial evaluator scoring a language model output on a single criterion.
First write exactly two sentences explaining your reasoning. Then output a JSON object on the final line.
Return the JSON object last, with no text after it.

Required JSON format:
{"score": <integer 1-5>, "max": 5, "reasoning": "<your two sentences combined into one>"}'

USER_PROMPT='Criterion: accuracy
Definition: Does the output correctly answer the question?

Original prompt:
What is 2 + 2?

Output to evaluate:
4'

REQUEST_BODY=$(printf '{"model":"%s","messages":[{"role":"system","content":"%s"},{"role":"user","content":"%s"}],"max_tokens":256,"temperature":0}' \
  "$MODEL" \
  "$(echo "$SYSTEM_PROMPT" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read())[1:-1])')" \
  "$(echo "$USER_PROMPT" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read())[1:-1])')")

RESPONSE=$(curl -s -X POST "${BASE_URL}/v1/chat/completions" \
  -H "Content-Type: application/json" \
  -d "$REQUEST_BODY" \
  --max-time 60)

# Check HTTP call succeeded (non-empty response)
if [ -z "$RESPONSE" ]; then
  check "/v1/chat/completions request" "empty response"
else
  check "/v1/chat/completions request" "ok"
fi

# Extract content from choices[0].message.content
CONTENT=$(echo "$RESPONSE" | python3 -c '
import json, sys
try:
  data = json.load(sys.stdin)
  print(data["choices"][0]["message"]["content"])
except Exception as e:
  print("")
')

if [ -n "$CONTENT" ]; then
  check "response has content" "ok"
else
  check "response has content" "empty content field"
fi

# Validate JSON with score field in response
SCORE=$(echo "$CONTENT" | python3 -c '
import re, json, sys
text = sys.stdin.read()
matches = re.findall(r"\{[^{}]*\}", text)
for m in reversed(matches):
  try:
    obj = json.loads(m)
    if isinstance(obj.get("score"), (int, float)):
      s = int(round(obj["score"]))
      if 1 <= s <= 5:
        print(s)
        exit(0)
  except:
    pass
print("")
')

if [ -n "$SCORE" ]; then
  check "response contains score 1-5" "ok"
  echo "  score=$SCORE"
else
  check "response contains score 1-5" "no valid score found in: $CONTENT"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"

if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
