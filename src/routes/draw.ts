/** draw surface (undian and bracket). One line per route; the work happens in `src/handlers/*_handler.ts`. */
import { Elysia } from 'elysia'
import { z } from 'zod'
import {
  drawBodySchema,
  drawResponseSchema,
  undianExportResponseSchema,
  undianLockResponseSchema,
} from '../../shared/undian'
import { bracketGalleryGetHandler } from '../handlers/bracket_gallery_get_handler'
import { drawCreateHandler } from '../handlers/draw_create_handler'
import { drawExportHandler } from '../handlers/draw_export_handler'
import { drawLockHandler } from '../handlers/draw_lock_handler'
import { drawSeniGetHandler } from '../handlers/draw_seni_get_handler'
import { drawTandingGetHandler } from '../handlers/draw_tanding_get_handler'
import { resolveTournament, tidSchema } from './context'

const drawParams = z.object({
  tid: tidSchema,
  id: z.coerce.number({ message: 'ID undian tidak valid.' }).int('ID undian tidak valid.').positive('ID undian tidak valid.'),
})

export const drawRoutes = new Elysia({ name: 'routes.draw' })
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('/draws/tanding', (ctx) => drawTandingGetHandler(ctx), { query: z.object({ kelas: z.string().optional() }) })
    .get('/draws/seni', (ctx) => drawSeniGetHandler(ctx), { query: z.object({ kategori: z.string().optional() }) })
    .get('/draws/brackets', (ctx) => bracketGalleryGetHandler(ctx))
    .post('/draws', (ctx) => drawCreateHandler(ctx), { body: drawBodySchema, response: drawResponseSchema })
    .post('/draws/:id/lock', (ctx) => drawLockHandler(ctx), { params: drawParams, response: undianLockResponseSchema })
    .post('/draws/:id/export', (ctx) => drawExportHandler(ctx), { params: drawParams, response: undianExportResponseSchema }),
  )
