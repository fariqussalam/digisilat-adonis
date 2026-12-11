/**
 * Per-socket mutation token bucket (docs/REALTIME_V2.md §5).
 *
 * Defaults: 20 mutations/s sustained, burst 40 (`LIVE_RATE_PER_SECOND` /
 * `LIVE_RATE_BURST`). `createRealtime` accepts overrides so the protocol tests
 * can drive it with a tiny bucket instead of firing 40 sockets' worth of
 * events.
 *
 * Reads (`sync`) are deliberately not rate-limited: a reconnecting screen must
 * be able to resynchronise immediately. Every mutation event carries an
 * `eventId`, so a rate-limited retry is safe to replay later.
 */
import { LIVE_RATE_BURST, LIVE_RATE_PER_SECOND } from '../../../shared/live-v2'

export interface LiveTokenBucket {
  /** Consume one token if available; `false` means the event must be rejected. */
  take(): boolean
  /** Tokens currently available (fractional refill included; diagnostics/tests). */
  available(): number
}

export interface LiveTokenBucketOptions {
  perSecond?: number
  burst?: number
  /** Injectable clock in **milliseconds**. Defaults to `Date.now()`. */
  now?: () => number
}

/** Classic lazy-refill token bucket. */
export function createLiveTokenBucket(options: LiveTokenBucketOptions = {}): LiveTokenBucket {
  const perSecond = Math.max(0, options.perSecond ?? LIVE_RATE_PER_SECOND)
  const burst = Math.max(1, options.burst ?? LIVE_RATE_BURST)
  const now = options.now ?? (() => Date.now())

  let tokens = burst
  let last = now()

  function refill(at: number): void {
    const elapsedMs = at - last
    if (elapsedMs <= 0) return
    last = at
    if (perSecond === 0) return
    tokens = Math.min(burst, tokens + (elapsedMs / 1000) * perSecond)
  }

  return {
    take() {
      refill(now())
      if (tokens < 1) return false
      tokens -= 1
      return true
    },
    available() {
      refill(now())
      return tokens
    },
  }
}
