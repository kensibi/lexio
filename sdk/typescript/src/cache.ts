import type { PromptResult } from './types.js';

interface CacheEntry {
  value: PromptResult;
  staleAt: number;   // Soft TTL
  expiresAt: number; // Hard TTL
}

export interface CacheLookupResult {
  value: PromptResult;
  isStale: boolean;
}

export class PromptCache {
  private store = new Map<string, CacheEntry>();
  private readonly staleAgeMs: number;
  private readonly maxAgeMs: number;
  private readonly maxItems: number;

  constructor(staleAgeSeconds: number, maxAgeSeconds = 86400, maxItems = 1000) {
    this.staleAgeMs = staleAgeSeconds * 1000;
    this.maxAgeMs = maxAgeSeconds * 1000;
    this.maxItems = maxItems;
  }

  private key(slug: string, tag: string, version: number): string {
    return `${slug}:${tag}:${version}`;
  }

  get(slug: string, tag?: string, version?: number): CacheLookupResult | null {
    const k = this.key(slug, tag ?? 'active', version ?? 0);
    const entry = this.store.get(k);
    if (!entry) return null;

    const now = Date.now();
    if (now > entry.expiresAt) {
      this.store.delete(k);
      return null;
    }

    // LRU: Move to end
    this.store.delete(k);
    this.store.set(k, entry);

    return {
      value: entry.value,
      isStale: now > entry.staleAt,
    };
  }

  set(slug: string, tag: string | null, version: number, value: PromptResult): void {
    const k = this.key(slug, tag ?? 'active', version);

    if (this.store.has(k)) {
      this.store.delete(k);
    } else if (this.store.size >= this.maxItems) {
      const firstKey = this.store.keys().next().value;
      if (firstKey !== undefined) this.store.delete(firstKey);
    }

    const now = Date.now();
    this.store.set(k, {
      value,
      staleAt: now + this.staleAgeMs,
      expiresAt: now + this.maxAgeMs,
    });
  }

  invalidate(slug: string): void {
    for (const key of this.store.keys()) {
      if (key.startsWith(`${slug}:`)) this.store.delete(key);
    }
  }

  clear(): void {
    this.store.clear();
  }
}
