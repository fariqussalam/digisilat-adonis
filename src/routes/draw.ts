import { Elysia } from 'elysia'
import { z } from 'zod'
import { drawBodySchema, drawResponseSchema, undianLockResponseSchema } from '../../shared/undian'
import { exportDrawFile, lockDraw, runDraw, undianSeniScreen, undianTandingScreen } from '../service/draw'
import { idSchema, resolveTournament, tidSchema } from './context'

const drawParams = z.object({ tid: tidSchema, id: idSchema('ID undian tidak valid.') })

function attachment(bytes: Uint8Array, filename: string, contentType: string): Response {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return new Response(bytes as BodyInit, {
    headers: {
      'content-type': contentType,
      'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'cache-control': 'no-store',
    },
  })
}

export const drawRoutes = new Elysia()
  .group('/turnamen/:tid', (app) => app
    .resolve(resolveTournament)
    .get('/draws/tanding', ({ db, tournament, query }) => ({ data: undianTandingScreen(db, tournament, query.kelas ?? null) }), {
      query: z.object({ kelas: z.string().optional() }),
    })
    .get('/draws/seni', ({ db, tournament, query }) => ({ data: undianSeniScreen(db, tournament, query.kategori ?? null) }), {
      query: z.object({ kategori: z.string().optional() }),
    })
    .post('/draws', ({ db, tournament, body }) => ({ data: { success: true as const, undian: runDraw(db, tournament, body) } }), {
      body: drawBodySchema,
      response: drawResponseSchema,
    })
    .post('/draws/:id/lock', ({ db, tournament, params }) => ({ data: { success: true as const, undian: lockDraw(db, tournament, params.id) } }), {
      params: drawParams,
      response: undianLockResponseSchema,
    })
    .get('/draws/:id/export', async ({ db, tournament, params }) => {
      const { bytes, filename } = await exportDrawFile(db, tournament, params.id)
      return attachment(bytes, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    }, { params: drawParams }),
  )
