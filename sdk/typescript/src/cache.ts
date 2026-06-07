import type { PromptResult } from './types.js';

interface CacheEntry {
  value: PromptResult;
  expiresAt: number;
}

export class PromptCache {
  private store = new Map<string, CacheEntry>();
  private readonly maxAgeMs: number;

  constructor(maxAgeSeconds: number) {
    this.maxAgeMs = maxAgeSeconds * 1000;
  }

  private key(slug: string, tag: string, version: number): string {
    return `${slug}:${tag}:${version}`;
  }

  get(slug: string, tag?: string, version?: number): PromptResult | null {
    const k = this.key(slug, tag ?? 'active', version ?? 0);
    const entry = this.store.get(k);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(k);
      return null;
    }
    return entry.value;
  }

  set(slug: string, tag: string | null, version: number, value: PromptResult): void {
    const k = this.key(slug, tag ?? 'active', version);
    this.store.set(k, { value, expiresAt: Date.now() + this.maxAgeMs });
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
