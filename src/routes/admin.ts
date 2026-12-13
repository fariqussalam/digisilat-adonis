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
import { validationError } from '../http/errors'
import { createCategory, deleteCategory, getCategory, listCategories, updateCategory } from '../service/category'
import {
  createParticipant,
  createParticipantGroup,
  deleteParticipant,
  listParticipants,
  participantForm,
  participantGroupOptions,
  participantOptions,
  updateParticipant,
} from '../service/participant'
import {
  createTournamentRecord,
  deleteTournamentData,
  deleteTournamentRecord,
  listTournaments,
  seedTournamentRecord,
  tournamentDetail,
  updateTournamentRecord,
} from '../service/tournament'
import { found, idSchema, ok, resolveTournament, tidSchema } from './context'

const categoryParams = z.object({ tid: tidSchema, type: kategoriTypeSchema, id: idSchema('ID kategori tidak valid.') })
const pesertaTypeParams = z.object({ tid: tidSchema, type: pesertaTypeSchema })
const pesertaItemParams = z.object({ tid: tidSchema, type: pesertaTypeSchema, id: idSchema('ID peserta tidak valid.') })
const pesertaGroupParams = z.object({ tid: tidSchema, type: z.enum(['tanding', 'seni']) })

const KATEGORI_NOT_FOUND = 'Kategori tidak ditemukan.'
const PESERTA_NOT_FOUND = 'Peserta tidak ditemukan.'

export const adminRoutes = new Elysia()
  .get('/turnamen', () => ({ data: listTournaments() }), { response: tournamentListResponseSchema })
  .post('/turnamen', ({ body, set }) => {
    set.status = 201
    return { data: { tournament: createTournamentRecord(body) } }
  }, { body: createTournamentBodySchema, response: { 201: tournamentDetailResponseSchema } })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('', ({ tournament }) => ({ data: { tournament: tournamentDetail(tournament) } }), { response: tournamentDetailResponseSchema })
    .patch('', ({ db, tournament, body }) => ({
      data: { tournament: found(updateTournamentRecord(tournament.id, body, db), 'Turnamen tidak ditemukan.') },
    }), { body: updateTournamentBodySchema, response: tournamentDetailResponseSchema })
    .delete('', ({ db, tournament }) => {
      deleteTournamentRecord(tournament, db)
      return ok
    }, { response: tournamentCommandResponseSchema })
    .post('/seed', ({ db, tournament }) => {
      seedTournamentRecord(tournament.id, db)
      return ok
    }, { response: tournamentCommandResponseSchema })
    .post('/clear-data', ({ db, tournament }) => {
      deleteTournamentData(tournament.id, db)
      return ok
    }, { response: tournamentCommandResponseSchema })

    .get('/categories', ({ db, tournament }) => ({ data: listCategories(db, tournament) }), { response: kategoriListResponseSchema })
    .get('/categories/:type/:id', ({ db, tournament, params }) => ({
      data: { kategori: found(getCategory(db, tournament.id, params.type, params.id), KATEGORI_NOT_FOUND) },
    }), { params: categoryParams, response: kategoriResourceResponseSchema })
    .post('/categories', ({ db, tournament, body, set }) => {
      set.status = 201
      return { data: { kategori: createCategory(db, tournament.id, body) } }
    }, { body: kategoriWriteBodySchema, response: { 201: kategoriResourceResponseSchema } })
    .patch('/categories/:type/:id', ({ db, tournament, params, body }) => {
      if (body.type !== params.type) throw validationError('type', `Tipe kategori harus ${params.type}.`)
      return { data: { kategori: found(updateCategory(db, tournament.id, params.type, params.id, body), KATEGORI_NOT_FOUND) } }
    }, { params: categoryParams, body: kategoriWriteBodySchema, response: kategoriResourceResponseSchema })
    .delete('/categories/:type/:id', ({ db, tournament, params }) => {
      found(deleteCategory(db, tournament.id, params.type, params.id), KATEGORI_NOT_FOUND)
      return ok
    }, { params: categoryParams, response: kategoriCommandResponseSchema })

    // Static `/options` and `/groups/...` are registered before `/:type/:id`.
    .get('/participants/:type', ({ db, tournament, params }) => ({ data: listParticipants(db, tournament, params.type) }), {
      params: pesertaTypeParams,
      response: pesertaAnyListResponseSchema,
    })
    .get('/participants/:type/options', ({ db, tournament, params }) => ({ data: participantOptions(db, tournament, params.type) }), {
      params: pesertaTypeParams,
      response: pesertaFormResponseSchema,
    })
    .get('/participants/:type/:id', ({ db, tournament, params }) => ({ data: participantForm(db, tournament, params.type, params.id) }), {
      params: pesertaItemParams,
      response: pesertaFormResponseSchema,
    })
    .get('/participants/groups/:type/options', ({ db, tournament, params }) => ({ data: participantGroupOptions(db, tournament, params.type) }), {
      params: pesertaGroupParams,
      response: pesertaGroupFormResponseSchema,
    })
    .post('/participants/groups/:type', ({ db, tournament, params, body, set }) => {
      set.status = 201
      return { data: createParticipantGroup(db, tournament, params.type, body) }
    }, { params: pesertaGroupParams, body: pesertaGroupWriteBodySchema, response: { 201: pesertaGroupResultResponseSchema } })
    .post('/participants/:type', ({ db, tournament, params, body, set }) => {
      set.status = 201
      return { data: { peserta: createParticipant(db, tournament, params.type, body) } }
    }, { params: pesertaTypeParams, body: pesertaWriteBodySchema, response: { 201: pesertaResourceResponseSchema } })
    .patch('/participants/:type/:id', ({ db, tournament, params, body }) => ({
      data: { peserta: found(updateParticipant(db, tournament, params.type, params.id, body), PESERTA_NOT_FOUND) },
    }), { params: pesertaItemParams, body: pesertaWriteBodySchema, response: pesertaResourceResponseSchema })
    .delete('/participants/:type/:id', ({ db, tournament, params }) => {
      found(deleteParticipant(db, tournament, params.type, params.id), PESERTA_NOT_FOUND)
      return ok
    }, { params: pesertaItemParams, response: pesertaCommandResponseSchema }),
  )
