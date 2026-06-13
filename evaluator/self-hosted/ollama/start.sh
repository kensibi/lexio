#!/usr/bin/env sh
set -eu

MODEL="${OLLAMA_MODEL:-phi3.5}"

ollama serve &
SERVER_PID="$!"

tries=0
until ollama list >/dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -gt 60 ]; then
    echo "Ollama did not become ready in time" >&2
    kill "$SERVER_PID" || true
    exit 1
  fi
  sleep 1
done

if ! ollama list | awk '{print $1}' | grep -qx "$MODEL"; then
  ollama pull "$MODEL"
fi

wait "$SERVER_PID"
