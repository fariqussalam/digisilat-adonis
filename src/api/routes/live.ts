/**
 * Realtime v2 live-screen routes.
 *
 * `GET /api/v2/live/token?type&matchId&role&judgeNo` mints the signed
 * capability the `/live` Socket.IO namespace requires (docs/REALTIME_V2.md §3).
 * The response carries the token, its expiry (unix epoch seconds) and the exact
 * claims it binds so the client can cache per `(type, matchId, role, judgeNo)`.
 *
 * Errors use the protocol's own codes (`INVALID_PAYLOAD`, `UNKNOWN_MATCH`)
 * rather than the generic API `BAD_REQUEST`/`NOT_FOUND` names, because the
 * client treats the token endpoint as part of the realtime protocol surface
 * (`shared/live-v2.ts` `liveErrorCodeSchema`). The HTTP status still follows
 * the API convention (400 / 404) and the body keeps the standard
 * `{ error: { code, message } }` envelope.
 */
import { z } from 'zod'
import { jsonResponse } from '../../../shared/http'
import { LIVE_TOKEN_PATH, liveMatchTypeSchema, liveRoleSchema } from '../../../shared/live-v2'
import { readMatchStatus } from '../../db/live-repos'
import type { ApiRoute } from '../index'
import { mintLiveToken } from '../../realtime/v2/token'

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
function queryRecord(request: Request | undefined): Record<string, string> {
  if (!request) return {}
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

export const liveRoutes: readonly ApiRoute[] = [
  {
    path: LIVE_TOKEN_PATH,
    methods: {
      GET: (deps) => {
        const parsed = liveTokenQuerySchema.safeParse(queryRecord(deps.request))
        if (!parsed.success) {
          const issue = parsed.error.issues[0]
          const path = issue && issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''
          return tokenError(
            'INVALID_PAYLOAD',
            `${path}${issue?.message ?? 'invalid token request'}`,
            400,
          )
        }

        const { type, matchId, role, judgeNo } = parsed.data
        // The match must exist in the physical table the request names; a token
        // for a non-existent match would only fail later at `sync`.
        if (readMatchStatus(matchId, type, deps.database) === null) {
          return tokenError('UNKNOWN_MATCH', `No ${type} match with id ${matchId}.`, 404)
        }

        const minted = mintLiveToken({
          matchId,
          type,
          role,
          ...(role === 'juri' ? { judgeNo } : {}),
        })

        // Matches `liveTokenResponseSchema` (shared/live-v2.ts); the API seam
        // wraps it in the standard `{ data }` success envelope.
        return {
          token: minted.token,
          expiresAt: minted.expiresAt,
          claims: {
            matchId,
            type,
            role,
            ...(role === 'juri' ? { judgeNo } : {}),
          },
        }
      },
    },
  },
]
