import { Elysia } from 'elysia'
import { rekapJuaraResponseSchema, rekapMedaliResponseSchema } from '../../shared/jadwal'
import { rekapJuaraScreen, rekapMedaliScreen } from '../service/recap'
import { resolveTournament } from './context'

export const recapRoutes = new Elysia()
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('/recaps/juara', ({ db, tournament }) => ({ data: rekapJuaraScreen(db, tournament) }), { response: rekapJuaraResponseSchema })
    .get('/recaps/medali', ({ db, tournament }) => ({ data: rekapMedaliScreen(db, tournament) }), { response: rekapMedaliResponseSchema })
    .get('/recaps/medali-seni', ({ db, tournament }) => ({ data: rekapMedaliScreen(db, tournament, true) }), { response: rekapMedaliResponseSchema }),
  )
