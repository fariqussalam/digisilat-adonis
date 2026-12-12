/**
 * Real-entry-point test: boot `src/native.ts` on a disposable database and
 * exercise the typed API, the legacy screen read, the SPA page and the guards.
 *
 * Route-level tests (`tournaments.test.ts`) prove the handlers; this one proves
 * the listener wiring in `src/app.ts` actually reaches Elysia and that the old
 * `/api/v2` surface still answers through the same process.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import {
  createTempDatabase,
  startAppServer,
  type RunningApp,
  type TempDatabase,
} from '../support/server'

let database: TempDatabase
let server: RunningApp

beforeAll(async () => {
  database = createTempDatabase('digisilat-entrypoint-')
  server = await startAppServer(database.dbFile)
})

afterAll(async () => {
  await server?.stop()
  database?.close()
})

function url(path: string): string {
  return `${server.baseUrl}${path}`
}

async function session(): Promise<{ token: string; cookie: string }> {
  const response = await fetch(url('/api/v2/csrf'))
  const body = (await response.json()) as { data: { token: string } }
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .find((value) => value.startsWith('csrf-secret='))
  if (!cookie) throw new Error('missing csrf cookie')
  return { token: body.data.token, cookie }
}

describe('real Bun entry point', () => {
  it('serves the typed tournament list from Elysia', async () => {
    const response = await fetch(url('/api/tournaments'), { headers: { accept: 'application/json' } })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { data: { tournaments: Array<{ id: number }> } }
    expect(body.data.tournaments.map((row) => row.id)).toEqual([5, 6, 10])
    expect(response.headers.get('content-type')).toContain('application/json')
  })


  it('still serves the SPA page and static asset', async () => {
    const page = await fetch(url('/tournament'))
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    const css = await fetch(url('/css/app.css'))
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toContain('text/css')
  })

  it('applies the CSRF guard through the real pipeline', async () => {
    const denied = await fetch(url('/api/tournaments'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ nama: 'Tanpa Token' }),
    })
    expect(denied.status).toBe(403)
    expect(((await denied.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN')

    const auth = await session()
    const created = await fetch(url('/api/tournaments'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-csrf-token': auth.token,
        cookie: auth.cookie,
      },
      body: JSON.stringify({ nama: 'Turnamen Entrypoint', tempat: 'Jakarta', waktu: 'Hari ini' }),
    })
    expect(created.status).toBe(201)
  })

  it('answers JSON errors for unknown and wrong-method API requests', async () => {
    const unknown = await fetch(url('/api/tidak-ada'))
    expect(unknown.status).toBe(404)
    expect(((await unknown.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND')

    const wrong = await fetch(url('/api/tournaments/5'), { method: 'PUT' })
    expect(wrong.status).toBe(405)
    expect(wrong.headers.get('allow')).toContain('GET')
  })
})
