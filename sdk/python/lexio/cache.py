from __future__ import annotations
import time
from typing import NamedTuple
from .models import PromptResult


class _Entry(NamedTuple):
    value: PromptResult
    stale_at: float
    expires_at: float


class CacheLookupResult(NamedTuple):
    value: PromptResult
    is_stale: bool


class PromptCache:
    def __init__(self, stale_age_seconds: int = 300, max_age_seconds: int = 86400, max_items: int = 1000):
        self._store: dict[str, _Entry] = {}
        self._stale_age = stale_age_seconds
        self._max_age = max_age_seconds
        self._max_items = max_items

    def _key(self, slug: str, tag: str | None, version: int | None) -> str:
        return f"{slug}:{tag or 'active'}:{version or 0}"

    def get(self, slug: str, tag: str | None = None, version: int | None = None) -> CacheLookupResult | None:
        k = self._key(slug, tag, version)
        entry = self._store.get(k)
        if entry is None:
            return None
        
        now = time.monotonic()
        if now > entry.expires_at:
            del self._store[k]
            return None
        
        # LRU: Move to end
        del self._store[k]
        self._store[k] = entry
        
        return CacheLookupResult(
            value=entry.value,
            is_stale=now > entry.stale_at
        )

    def set(self, slug: str, tag: str | None, version: int | None, value: PromptResult) -> None:
        k = self._key(slug, tag, version)
        
        if k in self._store:
            del self._store[k]
        elif len(self._store) >= self._max_items:
            first_key = next(iter(self._store))
            del self._store[first_key]
            
        now = time.monotonic()
        self._store[k] = _Entry(
            value=value,
            stale_at=now + self._stale_age,
            expires_at=now + self._max_age
        )

    def invalidate(self, slug: str) -> None:
        prefix = f"{slug}:"
        keys = [k for k in self._store if k.startswith(prefix)]
        for k in keys:
            del self._store[k]

    def clear(self) -> None:
        self._store.clear()
