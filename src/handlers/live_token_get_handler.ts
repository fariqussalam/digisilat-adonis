import { z } from 'zod'
import { jsonResponse } from '../../shared/http'
import { liveMatchTypeSchema, liveRoleSchema, type LiveTokenResponse } from '../../shared/live-v2'
import { findPertandingan, findPertandinganSeni } from '../db/repos'
import type { Db } from '../db/client'
import { mintLiveToken } from '../realtime/v2/token'
import type { TournamentContext } from '../routes/context'

/**
 * Query validation. `judgeNo` is required for `juri` (the scoring capability is
 * bound to a judge number) and ignored for every other role.
 */
const liveTokenQuerySchema = z
  .strictObject({
    type: liveMatchTypeSchema,
    matchId: z.coerce.number().int().positive(),
    role: liveRoleSchema,
    judgeNo: z.coerce.number().int().min(1).max(5).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.role === 'juri' && value.judgeNo === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['judgeNo'],
        message: 'judgeNo is required for role "juri"',
      })
    }
  })

/** Only the four documented query keys are read; unknown keys are ignored. */
function queryRecord(request: Request): Record<string, string> {
  const url = new URL(request.url)
  const record: Record<string, string> = {}
  for (const key of ['type', 'matchId', 'role', 'judgeNo']) {
    const value = url.searchParams.get(key)
    if (value !== null) record[key] = value
  }
  return record
}

function tokenError(code: 'INVALID_PAYLOAD' | 'UNKNOWN_MATCH', message: string, status: 400 | 404): Response {
  return jsonResponse({ error: { code, message } }, status)
}

/** Tournament of a match row; the `tanding` table is separate from `pertandingan_seni`. */
function matchTournamentId(db: Db, type: 'tanding' | 'tunggal' | 'ganda' | 'regu' | 'seni', matchId: number): number | null {
  const row = type === 'tanding' ? findPertandingan(matchId, db) : findPertandinganSeni(matchId, db)
  return row?.tournament_id ?? null
}

/** GET /api/turnamen/:tid/live/token?type&matchId&role&judgeNo — mint the `/live` capability. */
export function liveTokenGetHandler({ db, tournament, request }: TournamentContext & { request: Request }): Response | { data: LiveTokenResponse } {
  const parsed = liveTokenQuerySchema.safeParse(queryRecord(request))
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue && issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''
    return tokenError('INVALID_PAYLOAD', `${path}${issue?.message ?? 'invalid token request'}`, 400)
  }

  const { type, matchId, role, judgeNo } = parsed.data
  // A match from another tournament is unknown here, the same as a missing one.
  // A token for a missing match would only fail later at `sync`.
  if (matchTournamentId(db, type, matchId) !== tournament.id) {
    return tokenError('UNKNOWN_MATCH', `No ${type} match with id ${matchId}.`, 404)
  }

  const claims = { matchId, type, role, ...(role === 'juri' ? { judgeNo } : {}) }
  const minted = mintLiveToken(claims)
  // Matches `liveTokenResponseSchema`; the route wraps it in `{ data }`.
  return { data: { token: minted.token, expiresAt: minted.expiresAt, claims } }
}
