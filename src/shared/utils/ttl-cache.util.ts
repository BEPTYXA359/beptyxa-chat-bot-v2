interface CacheEntry<TValue> {
  value: TValue;
  storedAt: number;
}

/** Кэш в памяти с TTL и потолком записей; при переполнении вытесняет самую старую по вставке */
export class TtlCache<TValue> {
  private readonly entries = new Map<string, CacheEntry<TValue>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
  ) {}

  public get size(): number {
    return this.entries.size;
  }

  /** null — записи нет либо она истекла */
  public get(key: string): TValue | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (Date.now() - entry.storedAt >= this.ttlMs) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  public set(key: string, value: TValue): void {
    this.entries.set(key, { value, storedAt: Date.now() });
    if (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }
}
