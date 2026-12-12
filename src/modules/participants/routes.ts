/**
 * Typed participants API.
 *
 *   GET    /api/participants/:type               list (tanding/seni/official)
 *   GET    /api/participants/:type/options       create-form options
 *   GET    /api/participants/:type/:id           edit-form payload
 *   POST   /api/participants/:type               create one participant
 *   PATCH  /api/participants/:type/:id           update one participant
 *   DELETE /api/participants/:type/:id           delete one participant
 *   POST   /api/participants/groups/:type        bulk-create one kontingen's members
 *
 * The `:type` segment replaces the legacy hidden body field, so a payload can
 * never disagree with the branch that handles it.
 */
import { Elysia } from 'elysia'
import { z } from 'zod'
import {
  pesertaAnyListResponseSchema,
  pesertaCommandResponseSchema,
  pesertaFormResponseSchema,
  pesertaGroupResultResponseSchema,
  pesertaGroupFormResponseSchema,
  pesertaGroupWriteBodySchema,
  pesertaResourceResponseSchema,
  pesertaTypeSchema,
  pesertaWriteBodySchema,
} from '../../../shared/peserta'
import type { Db } from '../../db/client'
import { db as appDb } from '../../db/client'
import { ApiError } from '../../api/errors'
import { guardUnsafeRequest } from '../http'
import { guardTournamentScope } from '../tournament-scope'
import { loadPesertaGroupFormScreen } from './reads'
import {
  createParticipant,
  createParticipantGroup,
  deleteParticipant,
  listParticipants,
  participantForm,
  participantOptions,
  updateParticipant,
} from './service'

const pesertaParamsSchema = z.object({
  type: pesertaTypeSchema,
  id: z.coerce
    .number({ message: 'ID peserta tidak valid.' })
    .int('ID peserta tidak valid.')
    .positive('ID peserta tidak valid.'),
})

const pesertaTypeParamsSchema = z.object({ type: pesertaTypeSchema })

const groupParamsSchema = z.object({ type: z.enum(['tanding', 'seni']) })

export interface ParticipantsModuleOptions {
  readonly database?: () => Db
}

export function createParticipantsModule(options: ParticipantsModuleOptions = {}) {
  const getDatabase = options.database ?? (() => appDb())
  const database = (): Db => {
    const handle = getDatabase()
    if (!handle) throw new Error('participants API: database accessor returned no handle')
    return handle
  }

  return (
    new Elysia({ prefix: '/participants', name: 'api.participants' })
      .onBeforeHandle(({ request }) => {
        guardUnsafeRequest(request)
        if (request.method !== 'GET' && request.method !== 'HEAD') guardTournamentScope(request, database())
      })
      .get(
        '/:type',
        ({ params }) => ({ data: listParticipants(params.type, database()) }),
        { params: pesertaTypeParamsSchema, response: pesertaAnyListResponseSchema },
      )
      // Static `/options` must be registered before the `/:id` route.
      .get(
        '/:type/options',
        ({ params }) => ({ data: participantOptions(params.type, database()) }),
        { params: pesertaTypeParamsSchema, response: pesertaFormResponseSchema },
      )
      .get(
        '/:type/:id',
        ({ params }) => ({ data: participantForm(params.type, params.id, database()) }),
        { params: pesertaParamsSchema, response: pesertaFormResponseSchema },
      )
      .get(
        '/groups/:type/options',
        ({ params }) => ({
          data: loadPesertaGroupFormScreen({ type: params.type }, database()),
        }),
        { params: groupParamsSchema, response: pesertaGroupFormResponseSchema },
      )
      .post(
        '/groups/:type',
        ({ params, body, set }) => {
          set.status = 201
          return {
            data: createParticipantGroup(params.type, database(), body),
          }
        },
        {
          params: groupParamsSchema,
          body: pesertaGroupWriteBodySchema,
          response: { 201: pesertaGroupResultResponseSchema },
        },
      )
      .post(
        '/:type',
        ({ params, body, set }) => {
          set.status = 201
          return {
            data: { peserta: createParticipant(params.type, database(), body) },
          }
        },
        {
          params: pesertaTypeParamsSchema,
          body: pesertaWriteBodySchema,
          response: { 201: pesertaResourceResponseSchema },
        },
      )
      .patch(
        '/:type/:id',
        ({ params, body }) => {
          const peserta = updateParticipant(params.type, params.id, database(), body)
          if (!peserta) throw new ApiError('NOT_FOUND', 'Peserta tidak ditemukan.')
          return { data: { peserta } }
        },
        {
          params: pesertaParamsSchema,
          body: pesertaWriteBodySchema,
          response: pesertaResourceResponseSchema,
        },
      )
      .delete(
        '/:type/:id',
        ({ params }) => {
          if (!deleteParticipant(params.type, params.id, database())) {
            throw new ApiError('NOT_FOUND', 'Peserta tidak ditemukan.')
          }
          return { data: { success: true as const } }
        },
        { params: pesertaParamsSchema, response: pesertaCommandResponseSchema },
      )
  )
}
