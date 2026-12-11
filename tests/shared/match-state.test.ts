/**
 * Match lifecycle state machine — every status × action pair is pinned here.
 * Realtime v2 refuses illegal transitions with `INVALID_TRANSITION`.
 */
import { describe, expect, it } from 'bun:test'
import {
  canRunTimer,
  canScore,
  canTransition,
  MATCH_STATUSES,
  MATCH_TRANSITIONS,
  transitionMatch,
  type MatchAction,
  type MatchStatus,
} from '../../shared/match-state'

const ACTIONS: readonly MatchAction[] = ['start', 'finish', 'reset', 'redraw']

describe('match-state transitions', () => {
  it('starts only from BELUM_DIMULAI', () => {
    expect(transitionMatch('BELUM_DIMULAI', 'start')).toEqual({ ok: true, status: 'BERJALAN' })
    expect(transitionMatch('BERJALAN', 'start')).toEqual({
      ok: false,
      code: 'INVALID_TRANSITION',
      message: 'cannot start a match in status BERJALAN',
    })
    expect(transitionMatch('SELESAI', 'start').ok).toBe(false)
  })

  it('finishes only from BERJALAN', () => {
    expect(transitionMatch('BERJALAN', 'finish')).toEqual({ ok: true, status: 'SELESAI' })
    expect(transitionMatch('BELUM_DIMULAI', 'finish').ok).toBe(false)
    expect(transitionMatch('SELESAI', 'finish').ok).toBe(false)
  })

  it('reset is allowed from every status and is idempotent', () => {
    for (const status of MATCH_STATUSES) {
      expect(transitionMatch(status, 'reset')).toEqual({ ok: true, status: 'BELUM_DIMULAI' })
    }
  })

  it('redraw is allowed from every status', () => {
    for (const status of MATCH_STATUSES) {
      expect(transitionMatch(status, 'redraw')).toEqual({ ok: true, status: 'BELUM_DIMULAI' })
    }
  })

  it('covers every status/action pair (no accidental holes)', () => {
    for (const status of MATCH_STATUSES) {
      for (const action of ACTIONS) {
        const allowed = canTransition(status, action)
        const entry = MATCH_TRANSITIONS[status][action]
        expect(allowed).toBe(entry !== undefined)
      }
    }
  })

  it('reports the current status in the rejection message', () => {
    const result = transitionMatch('SELESAI', 'start')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toContain('SELESAI')
  })
})

describe('match-state scoring/timer guards', () => {
  it('refuses score changes on a finished match', () => {
    expect(canScore('BELUM_DIMULAI')).toBe(true)
    expect(canScore('BERJALAN')).toBe(true)
    expect(canScore('SELESAI')).toBe(false)
  })

  it('refuses timers on a finished match', () => {
    expect(canRunTimer('BELUM_DIMULAI')).toBe(true)
    expect(canRunTimer('BERJALAN')).toBe(true)
    expect(canRunTimer('SELESAI')).toBe(false)
  })
})
