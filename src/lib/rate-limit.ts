/** In-memory token bucket: `capacity` burst, refilled at `perSecond`. One per server process. */
export type Bucket = { tokens: number; at: number };

export class RateLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(
    readonly capacity: number,
    readonly perSecond: number,
    private now: () => number = Date.now,
    private maxKeys = 50_000,
  ) {}

  /** Takes `cost` tokens for `key`. Returns 0 if allowed, else seconds until it would be. */
  take(key: string, cost = 1): number {
    const now = this.now();
    const b = this.buckets.get(key);
    const tokens = b ? Math.min(this.capacity, b.tokens + ((now - b.at) / 1000) * this.perSecond) : this.capacity;
    if (tokens < cost) {
      if (b) Object.assign(b, { tokens, at: now });
      return Math.ceil((cost - tokens) / this.perSecond);
    }
    if (!b && this.buckets.size >= this.maxKeys) this.prune(now);
    this.buckets.delete(key);
    this.buckets.set(key, { tokens: tokens - cost, at: now });
    return 0;
  }

  /** Drops buckets that are full again (they behave like new ones), then the oldest if still too many. */
  prune(now = this.now()) {
    const fullAfterMs = (this.capacity / this.perSecond) * 1000;
    for (const [k, b] of this.buckets) if (now - b.at >= fullAfterMs) this.buckets.delete(k);
    for (const k of this.buckets.keys()) {
      if (this.buckets.size < this.maxKeys) break;
      this.buckets.delete(k);
    }
  }

  get size() {
    return this.buckets.size;
  }
}
