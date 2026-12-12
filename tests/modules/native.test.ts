import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'

const dir = mkdtempSync(join(tmpdir(), 'digisilat-native-'))
const dbFile = join(dir, 'empty.sqlite')
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`
let child: ReturnType<typeof Bun.spawn>

beforeAll(async () => {
  child = Bun.spawn(['bun', 'src/native.ts'], {
    cwd: join(import.meta.dir, '../..'),
    env: { ...process.env, DB_PATH: dbFile, HOST: '127.0.0.1', PORT: String(port), APP_BASIC_AUTH: '' },
    stdout: 'ignore', stderr: 'inherit',
  })
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('native server exited during startup')
    try {
      if ((await fetch(`${base}/api/csrf`)).ok) return
    } catch { /* waiting for listener */ }
    await Bun.sleep(100)
  }
  throw new Error('native server did not start')
})

afterAll(async () => {
  child?.kill()
  if (child) await child.exited
  rmSync(dir, { recursive: true, force: true })
})

describe('native listener on a fresh database', () => {
  it('migrates and serves typed and screen APIs', async () => {
    const list = await fetch(`${base}/api/tournaments`)
    expect(list.status).toBe(200)
    expect(((await list.json()) as { data: { tournaments: unknown[] } }).data.tournaments).toEqual([])
    // The retired /api/v2 addresses are gone.
    expect((await fetch(`${base}/api/v2/csrf`)).status).toBe(404)
    const connection = new Database(dbFile, { readonly: true })
    expect(connection.query('SELECT count(*) AS n FROM __drizzle_migrations').get()).toBeTruthy()
    connection.close()
  })

  it('guards writes and permits a CSRF-authenticated create', async () => {
    const body = JSON.stringify({ nama: 'Uji Native', tempat: 'Jakarta', waktu: 'Hari ini' })
    const denied = await fetch(`${base}/api/tournaments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    expect(denied.status).toBe(403)
    const session = await fetch(`${base}/api/csrf`)
    const token = ((await session.json()) as { data: { token: string } }).data.token
    const cookie = session.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ')
    const created = await fetch(`${base}/api/tournaments`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': token, cookie }, body,
    })
    expect(created.status).toBe(201)
    expect(((await (await fetch(`${base}/api/tournaments`)).json()) as { data: { tournaments: unknown[] } }).data.tournaments).toHaveLength(1)
  })

  it('serves the web page and static files while keeping unknown API and legacy actions out of the SPA', async () => {
    const page = await fetch(`${base}/tournament`)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    expect((await fetch(`${base}/css/app.css`)).status).toBe(200)
    const missing = await fetch(`${base}/api/missing`)
    expect(missing.status).toBe(404)
    expect(missing.headers.get('content-type')).toContain('application/json')
    expect((await fetch(`${base}/pertandingan/generate-jadwal`)).status).toBe(404)
    expect((await fetch(`${base}/tournament`, { method: 'POST' })).status).toBe(404)
  })

  it('routes the Socket.IO handshake on the same listener', async () => {
    const response = await fetch(`${base}/socket.io/?EIO=4&transport=polling`)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('sid')
  })
})
