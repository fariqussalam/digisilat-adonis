/**
 * Typed draw API.
 *
 *   GET  /api/draws/tanding?kelas=   draw screen for one class
 *   GET  /api/draws/seni?kategori=   draw screen for one seni category
 *   GET  /api/draws/brackets         bracket template gallery
 *   POST /api/draws                  randomise one class/category (redraw)
 *   POST /api/draws/:id/lock         lock the draw
 *   POST /api/draws/:id/export       write the bracket XLSX, return its filename
 */
import { Elysia } from 'elysia'
import { z } from 'zod'
import {
  drawBodySchema,
  drawResponseSchema,
  undianExportResponseSchema,
  undianLockResponseSchema,
} from '../../../shared/undian'
import type { Db } from '../../db/client'
import { db as appDb } from '../../db/client'
import { guardUnsafeRequest } from '../http'
import { guardTournamentScope } from '../tournament-scope'
import { loadUndianBaganScreen, loadUndianSeniScreen, loadUndianTandingScreen } from './screens'
import { draw, exportDraw, lock } from './service'

const undianParamsSchema = z.object({
  id: z.coerce
    .number({ message: 'ID undian tidak valid.' })
    .int('ID undian tidak valid.')
    .positive('ID undian tidak valid.'),
})

export interface DrawsModuleOptions {
  readonly database?: () => Db
  /** Test override for `exported/` (never point tests at real files). */
  readonly exportedDir?: string
}

export function createDrawsModule(options: DrawsModuleOptions = {}) {
  const getDatabase = options.database ?? (() => appDb())
  const database = (): Db => {
    const handle = getDatabase()
    if (!handle) throw new Error('draws API: database accessor returned no handle')
    return handle
  }

  return (
    new Elysia({ prefix: '/draws', name: 'api.draws' })
      .onBeforeHandle(({ request }) => {
      guardUnsafeRequest(request)
      if (request.method !== 'GET' && request.method !== 'HEAD') guardTournamentScope(request, database())
    })
      .get('/tanding', ({ query }) => ({ data: loadUndianTandingScreen(query.kelas ?? null, database()) }))
      .get('/seni', ({ query }) => ({ data: loadUndianSeniScreen(query.kategori ?? null, database()) }))
      .get('/brackets', () => ({ data: loadUndianBaganScreen(database()) }))
      .post('/', ({ body }) => ({ data: { success: true as const, undian: draw(database(), body) } }), {
        body: drawBodySchema,
        response: drawResponseSchema,
      })
      .post('/:id/lock', ({ params }) => ({ data: { success: true as const, undian: lock(database(), params.id) } }), {
        params: undianParamsSchema,
        response: undianLockResponseSchema,
      })
      .post(
        '/:id/export',
        async ({ params }) => ({
          data: await exportDraw(database(), params.id, options.exportedDir),
        }),
        { params: undianParamsSchema, response: undianExportResponseSchema },
      )
  )
}
