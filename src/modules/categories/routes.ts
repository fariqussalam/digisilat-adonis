/**
 * Typed categories API — `GET/POST /api/categories`,
 * `GET/PATCH/DELETE /api/categories/:type/:id`.
 *
 * The `type` segment keeps the four master tables in one address space without
 * encoded form fields; an unknown type is a `422` params error, not a legacy
 * `new undefined()` crash.
 */
import { Elysia } from 'elysia'
import { z } from 'zod'
import {
  kategoriCommandResponseSchema,
  kategoriListResponseSchema,
  kategoriResourceResponseSchema,
  kategoriTypeSchema,
  kategoriWriteBodySchema,
} from '../../../shared/kategori'
import type { Db } from '../../db/client'
import { db as appDb } from '../../db/client'
import { ApiError } from '../../api/errors'
import { guardUnsafeRequest } from '../http'
import { guardTournamentScope } from '../tournament-scope'
import {
  createCategoryRecord,
  deleteCategoryRecord,
  getCategoryResource,
  listCategoryScreen,
  updateCategoryRecord,
} from './service'

const categoryParamsSchema = z.object({
  type: kategoriTypeSchema,
  id: z.coerce
    .number({ message: 'ID kategori tidak valid.' })
    .int('ID kategori tidak valid.')
    .positive('ID kategori tidak valid.'),
})

export interface CategoriesModuleOptions {
  readonly database?: () => Db
}

export function createCategoriesModule(options: CategoriesModuleOptions = {}) {
  const getDatabase = options.database ?? (() => appDb())
  const database = (): Db => {
    const handle = getDatabase()
    if (!handle) throw new Error('categories API: database accessor returned no handle')
    return handle
  }

  return (
    new Elysia({ prefix: '/categories', name: 'api.categories' })
      .onBeforeHandle(({ request }) => {
        guardUnsafeRequest(request)
        if (request.method !== 'GET' && request.method !== 'HEAD') guardTournamentScope(request, database())
      })
      .get('/', () => ({ data: listCategoryScreen(database()) }), {
        response: kategoriListResponseSchema,
      })
      .get(
        '/:type/:id',
        ({ params }) => {
          const row = getCategoryResource(database(), params.type, params.id)
          if (!row) throw new ApiError('NOT_FOUND', 'Kategori tidak ditemukan.')
          return { data: { kategori: row } }
        },
        { params: categoryParamsSchema, response: kategoriResourceResponseSchema },
      )
      .post(
        '/',
        ({ body, set }) => {
          set.status = 201
          return { data: { kategori: createCategoryRecord(database(), body) } }
        },
        { body: kategoriWriteBodySchema, response: { 201: kategoriResourceResponseSchema } },
      )
      .patch(
        '/:type/:id',
        ({ params, body }) => {
          if (body.type !== params.type) {
            throw new ApiError('VALIDATION', 'Data permintaan tidak valid.', 422, {
              type: [`Tipe kategori harus ${params.type}.`],
            })
          }
          const row = updateCategoryRecord(database(), params.type, params.id, body)
          if (!row) throw new ApiError('NOT_FOUND', 'Kategori tidak ditemukan.')
          return { data: { kategori: row } }
        },
        {
          params: categoryParamsSchema,
          body: kategoriWriteBodySchema,
          response: kategoriResourceResponseSchema,
        },
      )
      .delete(
        '/:type/:id',
        ({ params }) => {
          if (!deleteCategoryRecord(database(), params.type, params.id)) {
            throw new ApiError('NOT_FOUND', 'Kategori tidak ditemukan.')
          }
          return { data: { success: true as const } }
        },
        { params: categoryParamsSchema, response: kategoriCommandResponseSchema },
      )
  )
}
