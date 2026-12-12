/**
 * Typed schedule API.
 *
 *   GET    /api/schedules/tanding?kelas=
 *   GET    /api/schedules/seni?kategori=
 *   GET    /api/schedules/seni/pools[/:nomor_pool]   read-only pool schedule
 *   POST   /api/schedules/tanding/generate
 *   PATCH  /api/schedules/tanding/settings
 *   PATCH  /api/schedules/tanding/matches/:id
 *   POST   /api/schedules/tanding/reset
 *   POST   /api/schedules/seni/generate
 *   PATCH  /api/schedules/seni/settings
 *   PATCH  /api/schedules/seni/matches/:id
 *   POST   /api/schedules/seni/reset-pool
 *   POST   /api/schedules/seni/reset-penampil
 *
 * Start/stop and winner announcement stay HTTP actions owned by Phase 6
 * (realtime/live scoring), not by this module.
 */
import { Elysia } from 'elysia'
import { z } from 'zod'
import {
  scheduleCommandResponseSchema,
  scheduleGenerateResponseSchema,
  seniMatchBodySchema,
  seniSettingsBodySchema,
  tandingMatchBodySchema,
  tandingSettingsBodySchema,
} from '../../../shared/jadwal'
import type { Db } from '../../db/client'
import { db as appDb } from '../../db/client'
import { guardUnsafeRequest } from '../http'
import { guardTournamentScope } from '../tournament-scope'
import {
  generateSeniSchedule,
  generateTandingSchedule,
  resetSeniPerformerNumbers,
  resetSeniPools,
  resetTandingSchedule,
  updateSeniMatch,
  updateSeniSettings,
  updateTandingMatch,
  updateTandingSettings,
} from './service'
import { loadJadwalSeniScreen, loadJadwalTandingScreen, loadSeniJadwalScreen } from './screens'

const matchParamsSchema = z.object({
  id: z.coerce
    .number({ message: 'ID pertandingan tidak valid.' })
    .int('ID pertandingan tidak valid.')
    .positive('ID pertandingan tidak valid.'),
})

export interface SchedulesModuleOptions {
  readonly database?: () => Db
}

export function createSchedulesModule(options: SchedulesModuleOptions = {}) {
  const getDatabase = options.database ?? (() => appDb())
  const database = (): Db => {
    const handle = getDatabase()
    if (!handle) throw new Error('schedules API: database accessor returned no handle')
    return handle
  }

  return new Elysia({ prefix: '/schedules', name: 'api.schedules' })
    .onBeforeHandle(({ request }) => {
      guardUnsafeRequest(request)
      if (request.method !== 'GET' && request.method !== 'HEAD') guardTournamentScope(request, database())
    })
    .get('/tanding', ({ query }) => ({ data: loadJadwalTandingScreen(query.kelas ?? null, database()) }))
    .get('/seni', ({ query }) => ({ data: loadJadwalSeniScreen(query.kategori ?? null, database()) }))
    .get('/seni/pools', () => ({ data: loadSeniJadwalScreen(null, database()) }))
    .get('/seni/pools/:nomor_pool', ({ params }) => ({ data: loadSeniJadwalScreen(params.nomor_pool, database()) }))
    .post('/tanding/generate', () => ({ data: generateTandingSchedule(database()) }), {
      response: scheduleGenerateResponseSchema,
    })
    .patch(
      '/tanding/settings',
      ({ body }) => {
        updateTandingSettings(database(), body)
        return { data: { success: true as const } }
      },
      { body: tandingSettingsBodySchema, response: scheduleCommandResponseSchema },
    )
    .patch(
      '/tanding/matches/:id',
      ({ params, body }) => {
        updateTandingMatch(database(), params.id, body)
        return { data: { success: true as const } }
      },
      {
        params: matchParamsSchema,
        body: tandingMatchBodySchema,
        response: scheduleCommandResponseSchema,
      },
    )
    .post(
      '/tanding/reset',
      () => {
        resetTandingSchedule(database())
        return { data: { success: true as const } }
      },
      { response: scheduleCommandResponseSchema },
    )
    .post('/seni/generate', () => ({ data: generateSeniSchedule(database()) }), {
      response: scheduleGenerateResponseSchema,
    })
    .patch(
      '/seni/settings',
      ({ body }) => {
        updateSeniSettings(database(), body)
        return { data: { success: true as const } }
      },
      { body: seniSettingsBodySchema, response: scheduleCommandResponseSchema },
    )
    .patch(
      '/seni/matches/:id',
      ({ params, body }) => {
        updateSeniMatch(database(), params.id, body)
        return { data: { success: true as const } }
      },
      {
        params: matchParamsSchema,
        body: seniMatchBodySchema,
        response: scheduleCommandResponseSchema,
      },
    )
    .post(
      '/seni/reset-pool',
      () => {
        resetSeniPools(database())
        return { data: { success: true as const } }
      },
      { response: scheduleCommandResponseSchema },
    )
    .post(
      '/seni/reset-penampil',
      () => {
        resetSeniPerformerNumbers(database())
        return { data: { success: true as const } }
      },
      { response: scheduleCommandResponseSchema },
    )
}
