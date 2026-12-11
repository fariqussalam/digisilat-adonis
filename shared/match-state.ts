/**
 * Match lifecycle state machine shared by the server (v2 enforcement) and the
 * React screens (button availability / optimistic guards).
 *
 * The legacy app expressed the same rules implicitly, and inconsistently: seni
 * publish set `SELESAI` (deviation V1) while the tanding announcement left the
 * match `BERJALAN` (deviation V4, deliberately preserved for v1). Realtime v2
 * makes the rules explicit:
 *
 *   BELUM_DIMULAI --start--> BERJALAN --finish--> SELESAI
 *        ^                      |                   |
 *        +------ reset ---------+-------------------+
 *        +------ redraw (admin, any status) --------+
 *
 * `reset` is idempotent (it is also the "Hentikan"/undo path on the operator
 * screens). Anything else is `INVALID_TRANSITION` with the current status.
 *
 * The v1 handlers do NOT call this module: v1 stays frozen until it is deleted.
 */
export type MatchStatus = 'BELUM_DIMULAI' | 'BERJALAN' | 'SELESAI'

export type MatchAction = 'start' | 'finish' | 'reset' | 'redraw'

export const MATCH_STATUSES: readonly MatchStatus[] = ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI']

export const MATCH_TRANSITIONS: Record<
  MatchStatus,
  Partial<Record<MatchAction, MatchStatus>>
> = {
  BELUM_DIMULAI: { start: 'BERJALAN', reset: 'BELUM_DIMULAI', redraw: 'BELUM_DIMULAI' },
  BERJALAN: { finish: 'SELESAI', reset: 'BELUM_DIMULAI', redraw: 'BELUM_DIMULAI' },
  SELESAI: { reset: 'BELUM_DIMULAI', redraw: 'BELUM_DIMULAI' },
}

export type MatchTransitionResult =
  | { ok: true; status: MatchStatus }
  | { ok: false; code: 'INVALID_TRANSITION'; message: string }

/** Apply one lifecycle action, or explain why it is not allowed. */
export function transitionMatch(status: MatchStatus, action: MatchAction): MatchTransitionResult {
  const next = MATCH_TRANSITIONS[status]?.[action]
  if (next === undefined) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `cannot ${action} a match in status ${status}`,
    }
  }
  return { ok: true, status: next }
}

/** Is the given action legal from this status? (UI affordance helper.) */
export function canTransition(status: MatchStatus, action: MatchAction): boolean {
  return MATCH_TRANSITIONS[status]?.[action] !== undefined
}

/**
 * Scoring is accepted while the match is running or still being set up; a
 * finished match is frozen until reset/redraw. (v1 accepted scores in every
 * status; v2 makes "finished" a real guard and keeps setup flexible.)
 */
export function canScore(status: MatchStatus): boolean {
  return status !== 'SELESAI'
}

/** The timer follows the match: never run it on a finished match. */
export function canRunTimer(status: MatchStatus): boolean {
  return status !== 'SELESAI'
}
