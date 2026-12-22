/**
 * Token bucket rate limiter, one per WebSocket connection.
 *
 * The bucket holds up to `capacity` tokens and refills at `perSecond`.
 * Each message costs one token. Short bursts (a fast paste, a reconnect
 * resending queued batches) are fine; a sustained flood runs the bucket dry.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  /** Take one token if available. Returns false when rate-limited. */
  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.perSecond);
    this.last = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
