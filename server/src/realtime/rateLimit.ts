/**
 * In-memory sliding-window rate limiter (per key). Used for socket events and
 * chat anti-spam. Entries are cleaned up lazily.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Returns true when the action is allowed. */
  consume(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const arr = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (arr.length >= this.limit) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(key, arr);
    return true;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  /** Periodically drop stale keys to avoid unbounded memory growth. */
  sweep(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    for (const [key, arr] of this.hits) {
      if (arr.length === 0 || arr[arr.length - 1] <= cutoff) this.hits.delete(key);
    }
  }
}

/** Small mutex that serialises async operations. */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn, fn);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
