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

type MatchTransitionResult =
  | { ok: true; status: MatchStatus }
  | { ok: false; code: 'INVALID_TRANSITION'; message: string }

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

export function canTransition(status: MatchStatus, action: MatchAction): boolean {
  return MATCH_TRANSITIONS[status]?.[action] !== undefined
}

export function canScore(status: MatchStatus): boolean {
  return status !== 'SELESAI'
}

export function canRunTimer(status: MatchStatus): boolean {
  return status !== 'SELESAI'
}
