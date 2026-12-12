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
import { categoryCreateHandler } from '../handlers/category_create_handler'
import { categoryDeleteHandler } from '../handlers/category_delete_handler'
import { categoryGetHandler } from '../handlers/category_get_handler'
import { categoryListHandler } from '../handlers/category_list_handler'
import { categoryUpdateHandler } from '../handlers/category_update_handler'
import { resolveTournament, tidSchema } from './context'

const categoryParams = z.object({
  tid: tidSchema,
  type: kategoriTypeSchema,
  id: z.coerce.number({ message: 'ID kategori tidak valid.' }).int('ID kategori tidak valid.').positive('ID kategori tidak valid.'),
})

export const adminRoutes = new Elysia({ name: 'routes.admin' })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('/categories', (ctx) => categoryListHandler(ctx), { response: kategoriListResponseSchema })
    .get('/categories/:type/:id', (ctx) => categoryGetHandler(ctx), { params: categoryParams, response: kategoriResourceResponseSchema })
    .post('/categories', (ctx) => categoryCreateHandler(ctx), { body: kategoriWriteBodySchema, response: { 201: kategoriResourceResponseSchema } })
    .patch('/categories/:type/:id', (ctx) => categoryUpdateHandler(ctx), { params: categoryParams, body: kategoriWriteBodySchema, response: kategoriResourceResponseSchema })
    .delete('/categories/:type/:id', (ctx) => categoryDeleteHandler(ctx), { params: categoryParams, response: kategoriCommandResponseSchema }),
  )
