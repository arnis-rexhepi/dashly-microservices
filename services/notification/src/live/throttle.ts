/**
 * Lets one update per key through every `intervalMs`, dropping the rest. Used to
 * keep the admin feed readable: couriers report their position every second or so,
 * and the admin map only needs a fresh dot every couple of seconds.
 */
export class KeyedThrottle {
  private readonly lastPassed = new Map<string, number>();

  constructor(
    private readonly intervalMs: number,
    /** Keys idle for this long are forgotten, so the map cannot grow forever. */
    private readonly forgetAfterMs = intervalMs * 30,
  ) {}

  /** True when this key may pass now; remembers the time when it does. */
  allow(key: string, now: number = Date.now()): boolean {
    const last = this.lastPassed.get(key);
    if (last !== undefined && now - last < this.intervalMs) return false;
    this.lastPassed.set(key, now);
    return true;
  }

  /** Forgets keys that have been quiet for a while. Call it from a timer. */
  prune(now: number = Date.now()): void {
    for (const [key, last] of this.lastPassed) {
      if (now - last >= this.forgetAfterMs) this.lastPassed.delete(key);
    }
  }

  /** Number of keys currently remembered. */
  get size(): number {
    return this.lastPassed.size;
  }
}

/**
 * A token bucket: `capacity` messages at once, refilled at `refillPerSecond`.
 * Each WebSocket gets one, so a buggy or hostile client cannot flood the server.
 */
export class TokenBucket {
  private tokens: number;
  private updatedAt: number;

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
    now: number = Date.now(),
  ) {
    this.tokens = capacity;
    this.updatedAt = now;
  }

  /** Takes one token. Returns false when the bucket is empty. */
  take(now: number = Date.now()): boolean {
    const elapsedSeconds = Math.max(0, now - this.updatedAt) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsedSeconds * this.refillPerSecond);
    this.updatedAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
