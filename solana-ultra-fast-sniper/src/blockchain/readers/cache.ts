interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface TtlCacheOptions {
  defaultTtlMs: number;
  maxEntries: number;
}

export class TtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(private readonly options: TtlCacheOptions) {}

  get size(): number {
    return this.entries.size;
  }

  get(key: string, nowMs = Date.now()): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }

    if (entry.expiresAt <= nowMs) {
      this.entries.delete(key);
      return undefined;
    }

    return entry.value;
  }

  set(key: string, value: T, ttlMs = this.options.defaultTtlMs, nowMs = Date.now()): void {
    if (ttlMs <= 0) {
      return;
    }

    this.entries.set(key, {
      value,
      expiresAt: nowMs + ttlMs
    });

    this.deleteExpired(nowMs);
    this.enforceMaxEntries();
  }

  deleteExpired(nowMs = Date.now()): void {
    for (const [key, entry] of this.entries.entries()) {
      if (entry.expiresAt <= nowMs) {
        this.entries.delete(key);
      }
    }
  }

  private enforceMaxEntries(): void {
    if (this.entries.size <= this.options.maxEntries) {
      return;
    }

    for (const key of this.entries.keys()) {
      this.entries.delete(key);
      if (this.entries.size <= this.options.maxEntries) {
        return;
      }
    }
  }
}

