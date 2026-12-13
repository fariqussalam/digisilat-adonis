import { Elysia } from 'elysia'
import { z } from 'zod'
import {
  scheduleCommandResponseSchema,
  scheduleGenerateResponseSchema,
  seniMatchBodySchema,
  seniSettingsBodySchema,
  tandingMatchBodySchema,
  tandingSettingsBodySchema,
} from '../../shared/jadwal'
import {
  buildSeniPrintList,
  generateSeniSchedule,
  loadJadwalSeniScreen,
  loadSeniJadwalScreen,
  resetSeniPerformerNumbers,
  resetSeniPools,
  updateSeniMatch,
  updateSeniSettings,
} from '../service/schedule-seni'
import {
  generateTandingSchedule,
  loadJadwalTandingScreen,
  printTanding,
  resetTandingSchedule,
  updateTandingMatch,
  updateTandingSettings,
} from '../service/schedule-tanding'
import { idSchema, ok, resolveTournament, tidSchema } from './context'

const matchParams = z.object({ tid: tidSchema, id: idSchema('ID pertandingan tidak valid.') })
const command = { response: scheduleCommandResponseSchema }

export const scheduleRoutes = new Elysia()
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('/schedules/tanding', ({ db, tournament, query }) => ({ data: loadJadwalTandingScreen(db, tournament, query.kelas ?? null) }), {
      query: z.object({ kelas: z.string().optional() }),
    })
    .get('/schedules/seni', ({ db, tournament, query }) => ({ data: loadJadwalSeniScreen(db, tournament, query.kategori ?? null) }), {
      query: z.object({ kategori: z.string().optional() }),
    })
    .get('/schedules/seni/pools', ({ db, tournament }) => ({ data: loadSeniJadwalScreen(db, tournament, null) }))
    .get('/schedules/seni/pools/:nomor_pool', ({ db, tournament, params }) => ({ data: loadSeniJadwalScreen(db, tournament, params.nomor_pool) }))
    .post('/schedules/tanding/generate', ({ db, tournament }) => ({ data: generateTandingSchedule(db, tournament) }), {
      response: scheduleGenerateResponseSchema,
    })
    .patch('/schedules/tanding/settings', ({ db, tournament, body }) => {
      updateTandingSettings(db, tournament, body)
      return ok
    }, { body: tandingSettingsBodySchema, ...command })
    .patch('/schedules/tanding/matches/:id', ({ db, tournament, params, body }) => {
      updateTandingMatch(db, tournament, params.id, body)
      return ok
    }, { params: matchParams, body: tandingMatchBodySchema, ...command })
    .post('/schedules/tanding/reset', ({ db, tournament }) => {
      resetTandingSchedule(db, tournament)
      return ok
    }, command)
    .post('/schedules/seni/generate', ({ db, tournament }) => ({ data: generateSeniSchedule(db, tournament) }), {
      response: scheduleGenerateResponseSchema,
    })
    .patch('/schedules/seni/settings', ({ db, tournament, body }) => {
      updateSeniSettings(db, tournament, body)
      return ok
    }, { body: seniSettingsBodySchema, ...command })
    .patch('/schedules/seni/matches/:id', ({ db, tournament, params, body }) => {
      updateSeniMatch(db, tournament, params.id, body)
      return ok
    }, { params: matchParams, body: seniMatchBodySchema, ...command })
    .post('/schedules/seni/reset-pool', ({ db, tournament }) => {
      resetSeniPools(db, tournament)
      return ok
    }, command)
    .post('/schedules/seni/reset-penampil', ({ db, tournament }) => {
      resetSeniPerformerNumbers(db, tournament)
      return ok
    }, command)
    .get('/schedules/print', ({ db, tournament, query }) => {
      if (query.jenis === 'seni') {
        const rows = buildSeniPrintList(tournament.id, { kategori: query.kategori, nomorPool: query.nomor ?? 'not_null', includePool: true }, db)
        return { jenis: 'seni' as const, nama: tournament.nama, rows }
      }
      return { jenis: 'tanding' as const, nama: tournament.nama, rows: printTanding(db, tournament.id, query.kelas, query.nomor) }
    }, {
      query: z.object({
        jenis: z.enum(['tanding', 'seni']),
        kelas: z.string().optional(),
        kategori: z.string().optional(),
        nomor: z.string().regex(/^[1-9]\d*$/).optional(),
      }),
    }),
  )
