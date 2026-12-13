import { z } from 'zod'
import { liveMatchTypeSchema, liveRoleSchema } from '../../shared/realtime'
import { findPertandingan, findPertandinganSeni } from '../db/repos'
import { mintLiveToken } from '../realtime/token'
import { found, type TournamentContext } from '../routes/context'

export const liveTokenQuerySchema = z
  .object({
    type: liveMatchTypeSchema,
    matchId: z.coerce.number().int().positive(),
    role: liveRoleSchema,
    judgeNo: z.coerce.number().int().min(1).max(5).optional(),
  })
  .refine((value) => value.role !== 'juri' || value.judgeNo !== undefined, {
    path: ['judgeNo'],
    message: 'judgeNo is required for role "juri"',
  })

/** GET /api/turnamen/:tid/live/token — mint the `/live` capability for one match and role. */
export function liveTokenGetHandler({ db, tournament, query }: TournamentContext & { query: z.infer<typeof liveTokenQuerySchema> }) {
  const { type, matchId, role, judgeNo } = query
  // A match from another tournament is treated the same as a missing one.
  const match = type === 'tanding' ? findPertandingan(matchId, db) : findPertandinganSeni(matchId, db)
  found(match?.tournament_id === tournament.id, `No ${type} match with id ${matchId}.`)
  const claims = { matchId, type, role, ...(role === 'juri' ? { judgeNo } : {}) }
  const minted = mintLiveToken(claims)
  return { data: { token: minted.token, expiresAt: minted.expiresAt, claims } }
}
