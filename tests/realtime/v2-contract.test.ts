/**
 * Realtime v2 wire contract — zod round-trips, rejection cases, timer math and
 * the role/rights table. The protocol server and the React client both import
 * `shared/live-v2.ts`, so these tests are the contract's single source of
 * truth.
 */
import { describe, expect, it } from 'bun:test'
import {
  formatLiveClock,
  LIVE_JUDGE_EVENTS,
  LIVE_RATE_BURST,
  LIVE_RATE_PER_SECOND,
  LIVE_ROLE_RIGHTS,
  LIVE_TOKEN_TTL_SECONDS,
  liveAckSchema,
  liveMatchFinishPayloadSchema,
  liveScoreAddPayloadSchema,
  liveSeniCommandPayloadSchema,
  liveStateSchema,
  liveSyncPayloadSchema,
  type LiveState,
  type LiveTokenResponse,
  liveTimerSchema,
  liveTokenResponseSchema,
  timerSeconds,
  type LiveRole,
  type LiveTimer,
} from '../../shared/live-v2'

const validScore = {
  matchId: 13,
  eventId: 'evt-1',
  round: 2,
  side: 'merah' as const,
  indicator: '+' as const,
  points: 3,
  label: '3',
}

describe('v2 payload schemas', () => {
  it('accepts a valid sync and an optional sinceVersion', () => {
    expect(liveSyncPayloadSchema.parse({ matchId: 1 })).toEqual({ matchId: 1 })
    expect(liveSyncPayloadSchema.parse({ matchId: 1, sinceVersion: 4 })).toEqual({
      matchId: 1,
      sinceVersion: 4,
    })
  })

  it('accepts every score shape the keypad can send', () => {
    expect(liveScoreAddPayloadSchema.parse(validScore)).toEqual(validScore)
    expect(liveScoreAddPayloadSchema.parse({ ...validScore, label: '1+3' }).label).toBe('1+3')
    expect(liveScoreAddPayloadSchema.parse({ ...validScore, points: -1, indicator: '-' })).toBeTruthy()
  })

  it('rejects malformed scores (round, side, eventId, points)', () => {
    expect(liveScoreAddPayloadSchema.safeParse({ ...validScore, round: 4 }).success).toBe(false)
    expect(liveScoreAddPayloadSchema.safeParse({ ...validScore, round: 0 }).success).toBe(false)
    expect(liveScoreAddPayloadSchema.safeParse({ ...validScore, side: 'kuning' }).success).toBe(false)
    expect(liveScoreAddPayloadSchema.safeParse({ ...validScore, eventId: '' }).success).toBe(false)
    expect(liveScoreAddPayloadSchema.safeParse({ ...validScore, points: 101 }).success).toBe(false)
    expect(liveScoreAddPayloadSchema.safeParse({ ...validScore, matchId: 0 }).success).toBe(false)
  })

  it('accepts a finish with a canonical reason and rejects free text', () => {
    const finish = {
      matchId: 3,
      eventId: 'e',
      winner: 'biru' as const,
      reason: 'MENANG_TEKNIK' as const,
    }
    expect(liveMatchFinishPayloadSchema.parse(finish)).toEqual(finish)
    expect(
      liveMatchFinishPayloadSchema.safeParse({ ...finish, reason: 'menang teknik' }).success,
    ).toBe(false)
  })

  it('accepts a seni command with loose data and rejects unknown kinds', () => {
    expect(
      liveSeniCommandPayloadSchema.parse({
        matchId: 7,
        eventId: 's1',
        kind: 'kemantapan',
        data: { nilai: 9 },
      }).kind,
    ).toBe('kemantapan')
    expect(
      liveSeniCommandPayloadSchema.safeParse({ matchId: 7, eventId: 's1', kind: 'sapu' }).success,
    ).toBe(false)
  })

  it('validates a token response', () => {
    const response: LiveTokenResponse = {
      token: 'abc.def',
      expiresAt: 1_800_000_000,
      claims: { matchId: 2, type: 'tanding', role: 'juri', judgeNo: 3 },
    }
    expect(liveTokenResponseSchema.parse(response)).toEqual(response)
    expect(
      liveTokenResponseSchema.safeParse({ ...response, claims: { ...response.claims, role: 'wasit' } })
        .success,
    ).toBe(false)
  })
})

describe('v2 ack schema', () => {
  it('accepts ok and error envelopes', () => {
    expect(liveAckSchema.parse({ ok: true, version: 2 })).toEqual({ ok: true, version: 2 })
    expect(liveAckSchema.parse({ ok: true, version: 2, replayed: true }).ok).toBe(true)
    expect(
      liveAckSchema.parse({ ok: false, code: 'RATE_LIMITED', message: 'slow down' }).ok,
    ).toBe(false)
  })

  it('rejects unknown error codes and negative versions', () => {
    expect(liveAckSchema.safeParse({ ok: false, code: 'OOPS', message: 'x' }).success).toBe(false)
    expect(liveAckSchema.safeParse({ ok: true, version: -1 }).success).toBe(false)
  })
})

describe('v2 state/timer', () => {
  const timer: LiveTimer = {
    mode: 'countdown',
    running: true,
    startedAt: 1_000_000,
    durationSeconds: 120,
    updatedAt: '2026-12-11 10:00:00',
  }

  it('accepts the state envelope', () => {
    const state: LiveState = { matchId: 5, type: 'tanding', version: 3, payload: { id: 5 }, timer }
    expect(liveStateSchema.parse(state)).toEqual(state)
  })

  it('derives a countdown from the server anchor', () => {
    expect(timerSeconds(timer, 1_000_000)).toBe(120)
    expect(timerSeconds(timer, 1_030_000)).toBe(90)
    expect(timerSeconds(timer, 1_500_000)).toBe(0)
  })

  it('derives a countup from the server anchor', () => {
    const countup: LiveTimer = { ...timer, mode: 'countup', durationSeconds: 30 }
    expect(timerSeconds(countup, 1_000_000)).toBe(30)
    expect(timerSeconds(countup, 1_010_000)).toBe(40)
  })

  it('returns the stored value when stopped and clamps junk', () => {
    expect(timerSeconds({ ...timer, running: false }, 9_999_999)).toBe(120)
    expect(timerSeconds({ ...timer, running: false, durationSeconds: -5 })).toBe(0)
    expect(formatLiveClock(-3)).toBe('00:00')
  })

  it('formats mm:ss with the legacy hour wrap', () => {
    expect(formatLiveClock(0)).toBe('00:00')
    expect(formatLiveClock(59)).toBe('00:59')
    expect(formatLiveClock(60)).toBe('01:00')
    expect(formatLiveClock(3599)).toBe('59:59')
    expect(formatLiveClock(3600)).toBe('00:00')
  })
})

describe('v2 role rights', () => {
  it('restricts display to sync and juri to the score events', () => {
    expect(LIVE_ROLE_RIGHTS.display).toEqual(['sync'])
    expect(LIVE_ROLE_RIGHTS.juri).toContain('score:add')
    expect(LIVE_ROLE_RIGHTS.juri).toContain('score:remove')
    expect(LIVE_ROLE_RIGHTS.juri).not.toContain('timer:start')
    expect(LIVE_ROLE_RIGHTS.juri).not.toContain('match:finish')
  })

  it('gives the timer role the timer events and round control', () => {
    for (const event of [
      'sync',
      'round:set',
      'timer:set',
      'timer:start',
      'timer:stop',
      'timer:reset',
    ] as const) {
      expect(LIVE_ROLE_RIGHTS.timer).toContain(event)
    }
    expect(LIVE_ROLE_RIGHTS.timer).not.toContain('score:add')
    expect(LIVE_ROLE_RIGHTS.timer).not.toContain('seni:command')
  })

  it('lets dewan/admin operate the match and the seni commands', () => {
    for (const role of ['admin', 'dewan'] as const) {
      expect(LIVE_ROLE_RIGHTS[role]).toContain('match:start')
      expect(LIVE_ROLE_RIGHTS[role]).toContain('match:finish')
      expect(LIVE_ROLE_RIGHTS[role]).toContain('round:set')
      expect(LIVE_ROLE_RIGHTS[role]).toContain('seni:command')
    }
  })

  it('requires a judge binding only for scoring', () => {
    expect([...LIVE_JUDGE_EVENTS]).toEqual(['score:add', 'score:remove'])
    for (const role of Object.keys(LIVE_ROLE_RIGHTS) as LiveRole[]) {
      expect(Array.isArray(LIVE_ROLE_RIGHTS[role])).toBe(true)
    }
  })

  it('keeps sane protocol constants', () => {
    expect(LIVE_RATE_BURST).toBeGreaterThan(0)
    expect(LIVE_RATE_PER_SECOND).toBeGreaterThan(0)
    expect(LIVE_TOKEN_TTL_SECONDS).toBe(8 * 60 * 60)
  })
})
