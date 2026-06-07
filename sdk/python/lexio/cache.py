from __future__ import annotations
import time
from typing import NamedTuple
from .models import PromptResult


class _Entry(NamedTuple):
    value: PromptResult
    expires_at: float


class PromptCache:
    def __init__(self, max_age_seconds: int = 300):
        self._store: dict[str, _Entry] = {}
        self._max_age = max_age_seconds

    def _key(self, slug: str, tag: str | None, version: int | None) -> str:
        return f"{slug}:{tag or 'active'}:{version or 0}"

    def get(self, slug: str, tag: str | None = None, version: int | None = None) -> PromptResult | None:
        k = self._key(slug, tag, version)
        entry = self._store.get(k)
        if entry is None:
            return None
        if time.monotonic() > entry.expires_at:
            del self._store[k]
            return None
        return entry.value

    def set(self, slug: str, tag: str | None, version: int | None, value: PromptResult) -> None:
        k = self._key(slug, tag, version)
        self._store[k] = _Entry(value=value, expires_at=time.monotonic() + self._max_age)

    def invalidate(self, slug: str) -> None:
        prefix = f"{slug}:"
        keys = [k for k in self._store if k.startswith(prefix)]
        for k in keys:
            del self._store[k]

    def clear(self) -> None:
        self._store.clear()
