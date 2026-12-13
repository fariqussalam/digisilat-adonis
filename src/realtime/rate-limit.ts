import { LIVE_RATE_BURST, LIVE_RATE_PER_SECOND } from '../../shared/realtime'

export interface LiveTokenBucket {
  take(): boolean
  available(): number
}

interface LiveTokenBucketOptions {
  perSecond?: number
  burst?: number
  now?: () => number
}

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
