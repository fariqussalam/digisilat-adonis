/**
 * Typed tournaments API — `src/modules/tournaments`.
 *
 * Phase 1 proves the boundary with the list read; Phase 2 adds the write
 * surface over the same service. Every handler is a thin adapter:
 *
 *   route params/body (validated by the shared zod schema)
 *     -> service (normalises/projects)
 *     -> domain function (owns the rule, transaction and timestamps).
 *
 * Responses keep the existing `{ data }` envelope and are validated by the
 * same schema the React client imports, so an accidental extra column fails
 * server-side instead of leaking.
 */
import { Elysia } from 'elysia'
import { z } from 'zod'
import {
  createTournamentBodySchema,
  tournamentCommandResponseSchema,
  tournamentDetailResponseSchema,
  tournamentListResponseSchema,
} from '../../../shared/tournament'
import { db as appDb, type Db } from '../../db/client'
import { ApiError } from '../../api/errors'
import { guardUnsafeRequest } from '../http'
import { parseTournamentUpdate } from './update-body'
import {
  activateTournamentRecord,
  clearTournamentData,
  createTournamentRecord,
  deleteTournamentRecord,
  getTournamentDetail,
  listTournaments,
  seedTournamentRecord,
  updateTournamentRecord,
} from './service'

/** `:id` arrives as a URL string; validate and coerce it once. */
const tournamentIdParamsSchema = z.object({
  id: z.coerce
    .number({ message: 'ID turnamen tidak valid.' })
    .int('ID turnamen tidak valid.')
    .positive('ID turnamen tidak valid.'),
})

export type TournamentIdParams = z.output<typeof tournamentIdParamsSchema>

export interface TournamentsModuleOptions {
  /**
   * Database accessor. Defaults to the process-wide handle; tests inject a
   * disposable imported seed so they never touch `data/digisilat.sqlite`.
   */
  readonly database?: () => Db
  /** Logo destination override (tests); defaults to `public/uploads`. */
  readonly uploadsDirectory?: string
}

/** `null`/`false` from the service means "row missing", mapped to a 404. */
function requireTournament<T>(value: T | null | false, message: string): T {
  if (value === null || value === false) throw new ApiError('NOT_FOUND', message)
  return value
}

export function createTournamentsModule(options: TournamentsModuleOptions = {}) {
  const getDatabase = options.database ?? (() => appDb())
  // A broken test/dev accessor must fail loudly instead of falling through to
  // the default `data/digisilat.sqlite` (which holds operator data).
  const database = (): Db => {
    const handle = getDatabase()
    if (!handle) throw new Error('tournaments API: database accessor returned no handle')
    return handle
  }

  return (
    new Elysia({ prefix: '/tournaments', name: 'api.tournaments' })
      .onBeforeHandle(({ request }) => guardUnsafeRequest(request))
      .get('/', () => ({ data: listTournaments(database()) }), {
        detail: { summary: 'Daftar turnamen' },
        response: tournamentListResponseSchema,
      })
      .get(
        '/:id',
        ({ params }) =>
          ({
            data: {
              tournament: requireTournament(
                getTournamentDetail(database(), params.id),
                'Turnamen tidak ditemukan.',
              ),
            },
          }),
        {
          params: tournamentIdParamsSchema,
          response: tournamentDetailResponseSchema,
        },
      )
      .post(
        '/',
        ({ body, set }) => {
          set.status = 201
          return {
            data: { tournament: createTournamentRecord(database(), body) },
          }
        },
        { body: createTournamentBodySchema, response: { 201: tournamentDetailResponseSchema } },
      )
      .patch(
        '/:id',
        async ({ params, body, request }) => {
          const db = database()
          // Check existence before writing an uploaded file (no orphan logos
          // for a missing row); the update itself is still the authority.
          requireTournament(getTournamentDetail(db, params.id), 'Turnamen tidak ditemukan.')
          const input = await parseTournamentUpdate(
            body,
            request.headers.get('content-type') ?? '',
            { uploadsDirectory: options.uploadsDirectory },
          )
          return {
            data: {
              tournament: requireTournament(
                updateTournamentRecord(db, params.id, input),
                'Turnamen tidak ditemukan.',
              ),
            },
          }
        },
        {
          params: tournamentIdParamsSchema,
          response: tournamentDetailResponseSchema,
        },
      )
      .delete(
        '/:id',
        ({ params }) => {
          const db = database()
          if (getTournamentDetail(db, params.id)?.is_active === 1) {
            throw new ApiError('CONFLICT', 'Turnamen aktif tidak dapat dihapus.')
          }
          requireTournament(deleteTournamentRecord(db, params.id), 'Turnamen tidak ditemukan.')
          return { data: { success: true as const } }
        },
        { params: tournamentIdParamsSchema, response: tournamentCommandResponseSchema },
      )
      .post(
        '/:id/activate',
        ({ params }) => {
          requireTournament(
            activateTournamentRecord(database(), params.id),
            'Turnamen tidak ditemukan.',
          )
          return { data: { success: true as const } }
        },
        { params: tournamentIdParamsSchema, response: tournamentCommandResponseSchema },
      )
      .post(
        '/:id/seed',
        ({ params }) => {
          const db = database()
          const result = seedTournamentRecord(db, params.id)
          if (!result.found) throw new ApiError('NOT_FOUND', 'Turnamen tidak ditemukan.')
          if (!result.success) {
            throw new ApiError('INTERNAL', 'Data contoh tidak tersedia.')
          }
          return { data: { success: true as const } }
        },
        { params: tournamentIdParamsSchema, response: tournamentCommandResponseSchema },
      )
      .post(
        '/:id/clear-data',
        ({ params }) => {
          const db = database()
          requireTournament(getTournamentDetail(db, params.id), 'Turnamen tidak ditemukan.')
          clearTournamentData(db, params.id)
          return { data: { success: true as const } }
        },
        { params: tournamentIdParamsSchema, response: tournamentCommandResponseSchema },
      )
  )
}
