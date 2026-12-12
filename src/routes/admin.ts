/**
 * Admin surface: tournaments, categories, participants and officials.
 * One line per route; the work happens in `src/handlers/*_handler.ts`.
 */
import { Elysia } from 'elysia'
import { z } from 'zod'
import {
  kategoriCommandResponseSchema,
  kategoriListResponseSchema,
  kategoriResourceResponseSchema,
  kategoriTypeSchema,
  kategoriWriteBodySchema,
} from '../../shared/kategori'
import {
  pesertaAnyListResponseSchema,
  pesertaCommandResponseSchema,
  pesertaFormResponseSchema,
  pesertaGroupFormResponseSchema,
  pesertaGroupResultResponseSchema,
  pesertaGroupWriteBodySchema,
  pesertaResourceResponseSchema,
  pesertaTypeSchema,
  pesertaWriteBodySchema,
} from '../../shared/peserta'
import {
  createTournamentBodySchema,
  tournamentCommandResponseSchema,
  tournamentDetailResponseSchema,
  tournamentListResponseSchema,
  updateTournamentBodySchema,
} from '../../shared/tournament'
import { categoryCreateHandler } from '../handlers/category_create_handler'
import { categoryDeleteHandler } from '../handlers/category_delete_handler'
import { categoryGetHandler } from '../handlers/category_get_handler'
import { categoryListHandler } from '../handlers/category_list_handler'
import { categoryUpdateHandler } from '../handlers/category_update_handler'
import { participantCreateHandler } from '../handlers/participant_create_handler'
import { participantDeleteHandler } from '../handlers/participant_delete_handler'
import { participantGetHandler } from '../handlers/participant_get_handler'
import { participantGroupCreateHandler } from '../handlers/participant_group_create_handler'
import { participantGroupOptionsHandler } from '../handlers/participant_group_options_handler'
import { participantListHandler } from '../handlers/participant_list_handler'
import { participantOptionsHandler } from '../handlers/participant_options_handler'
import { participantUpdateHandler } from '../handlers/participant_update_handler'
import { tournamentClearDataHandler } from '../handlers/tournament_clear_data_handler'
import { tournamentCreateHandler } from '../handlers/tournament_create_handler'
import { tournamentDeleteHandler } from '../handlers/tournament_delete_handler'
import { tournamentGetHandler } from '../handlers/tournament_get_handler'
import { tournamentListHandler } from '../handlers/tournament_list_handler'
import { tournamentSeedHandler } from '../handlers/tournament_seed_handler'
import { tournamentUpdateHandler } from '../handlers/tournament_update_handler'
import { resolveTournament, tidSchema } from './context'

const categoryParams = z.object({
  tid: tidSchema,
  type: kategoriTypeSchema,
  id: z.coerce.number({ message: 'ID kategori tidak valid.' }).int('ID kategori tidak valid.').positive('ID kategori tidak valid.'),
})

const pesertaTypeParams = z.object({ tid: tidSchema, type: pesertaTypeSchema })

const pesertaItemParams = z.object({
  tid: tidSchema,
  type: pesertaTypeSchema,
  id: z.coerce.number({ message: 'ID peserta tidak valid.' }).int('ID peserta tidak valid.').positive('ID peserta tidak valid.'),
})

const pesertaGroupParams = z.object({ tid: tidSchema, type: z.enum(['tanding', 'seni']) })

export const adminRoutes = new Elysia({ name: 'routes.admin' })
  .get('/turnamen', () => tournamentListHandler(), { response: tournamentListResponseSchema })
  .post('/turnamen', (ctx) => tournamentCreateHandler(ctx), { body: createTournamentBodySchema, response: { 201: tournamentDetailResponseSchema } })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('', (ctx) => tournamentGetHandler(ctx), { response: tournamentDetailResponseSchema })
    .patch('', (ctx) => tournamentUpdateHandler(ctx), { body: updateTournamentBodySchema, response: tournamentDetailResponseSchema })
    .delete('', (ctx) => tournamentDeleteHandler(ctx), { response: tournamentCommandResponseSchema })
    .post('/seed', (ctx) => tournamentSeedHandler(ctx), { response: tournamentCommandResponseSchema })
    .post('/clear-data', (ctx) => tournamentClearDataHandler(ctx), { response: tournamentCommandResponseSchema })
    .get('/categories', (ctx) => categoryListHandler(ctx), { response: kategoriListResponseSchema })
    .get('/categories/:type/:id', (ctx) => categoryGetHandler(ctx), { params: categoryParams, response: kategoriResourceResponseSchema })
    .post('/categories', (ctx) => categoryCreateHandler(ctx), { body: kategoriWriteBodySchema, response: { 201: kategoriResourceResponseSchema } })
    .patch('/categories/:type/:id', (ctx) => categoryUpdateHandler(ctx), { params: categoryParams, body: kategoriWriteBodySchema, response: kategoriResourceResponseSchema })
    .delete('/categories/:type/:id', (ctx) => categoryDeleteHandler(ctx), { params: categoryParams, response: kategoriCommandResponseSchema })
    // Static `/options` and `/groups/...` are registered before `/:type/:id`.
    .get('/participants/:type', (ctx) => participantListHandler(ctx), { params: pesertaTypeParams, response: pesertaAnyListResponseSchema })
    .get('/participants/:type/options', (ctx) => participantOptionsHandler(ctx), { params: pesertaTypeParams, response: pesertaFormResponseSchema })
    .get('/participants/:type/:id', (ctx) => participantGetHandler(ctx), { params: pesertaItemParams, response: pesertaFormResponseSchema })
    .get('/participants/groups/:type/options', (ctx) => participantGroupOptionsHandler(ctx), { params: pesertaGroupParams, response: pesertaGroupFormResponseSchema })
    .post('/participants/groups/:type', (ctx) => participantGroupCreateHandler(ctx), {
      params: pesertaGroupParams,
      body: pesertaGroupWriteBodySchema,
      response: { 201: pesertaGroupResultResponseSchema },
    })
    .post('/participants/:type', (ctx) => participantCreateHandler(ctx), {
      params: pesertaTypeParams,
      body: pesertaWriteBodySchema,
      response: { 201: pesertaResourceResponseSchema },
    })
    .patch('/participants/:type/:id', (ctx) => participantUpdateHandler(ctx), { params: pesertaItemParams, body: pesertaWriteBodySchema, response: pesertaResourceResponseSchema })
    .delete('/participants/:type/:id', (ctx) => participantDeleteHandler(ctx), { params: pesertaItemParams, response: pesertaCommandResponseSchema }),
  )
