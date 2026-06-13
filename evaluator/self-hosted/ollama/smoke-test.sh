#!/usr/bin/env sh
set -eu

BASE_URL="${1:-http://localhost:11434}"
MODEL="${2:-phi3.5}"

curl -fsS "$BASE_URL/api/tags" >/dev/null

curl -fsS "$BASE_URL/v1/chat/completions" \
  -H "Content-Type: application/json" \
  -d "{
    \"model\": \"$MODEL\",
    \"messages\": [
      {\"role\": \"system\", \"content\": \"Return only JSON.\"},
      {\"role\": \"user\", \"content\": \"Return {\\\"score\\\": 5}.\"}
    ],
    \"temperature\": 0,
    \"max_tokens\": 64
  }"
