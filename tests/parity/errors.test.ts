/**
 * Error behaviour (P6a — robustness).
 *
 * The legacy app had no exception handler: Adonis rendered an HTML error page
 * for 404 (route not found / `findOrFail`) and 500 (anything uncaught). The
 * rewrite keeps the status codes, `text/html` body and shield headers but must
 * never leak a stack trace — in development **or** production. Server-side
 * logging of the 500 is part of the contract (operators need the trace).
 *
 * Pages are React now, so the server-side 500 is exercised through a mounted
 * POST handler (`/peserta/update/tanding` with a missing row throws like legacy
 * `findOrFail`); the former `rekap-medali` render crash lives in the API screen
 * loader and no longer reaches the HTML error handler.
 *
 * These tests boot the REAL `bun src/server.ts` as a subprocess because
 * `NODE_ENV` is read once at module load (`src/config.ts`), so an in-process
 * switch would not exercise the production branch faithfully. Each server gets
 * its own freshly imported copy of the golden seed DB, so the active tournament
 * the throwing POST handler needs is reproduced deterministically and the repo's
 * `data/` DB is never touched.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importDatabase } from '../../src/db/import'

const repoRoot = join(import.meta.dir, '..', '..')
const seedDb = join(repoRoot, 'seed', 'digisilat.seed.sqlite')

interface ServerProcess {
  baseUrl: string
  stderr: () => string
  stop: () => Promise<void>
  cleanup: () => void
}

const decoder = new TextDecoder()

/** `GET /api/v2/csrf` -> token + signed cookie (pages are React, no markup). */
async function bootstrapCsrf(baseUrl: string): Promise<{ token: string; cookie: string }> {
  const response = await fetch(`${baseUrl}/api/v2/csrf`)
  const body = (await response.json()) as { data: { token: string } }
  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? '']
  const cookie = setCookies
    .filter(Boolean)
    .map((value) => value.split(';')[0])
    .join('; ')
  return { token: body.data.token, cookie }
}

/** POST a urlencoded form that reaches a mounted handler (valid CSRF). */
async function postThrowingHandler(baseUrl: string): Promise<Response> {
  const { token, cookie } = await bootstrapCsrf(baseUrl)
  return fetch(`${baseUrl}/peserta/update/tanding`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
    body: new URLSearchParams({
      _csrf: token,
      type: 'tanding',
      id: '99999',
      nama: 'Tidak Ada',
      kelas: '3',
      kontingen: '7',
    }).toString(),
  })
}

async function startServerProcess(nodeEnv: 'production' | 'development'): Promise<ServerProcess> {
  const dir = mkdtempSync(join(tmpdir(), `digisilat-errors-${nodeEnv}-`))
  const dbFile = join(dir, 'digisilat.sqlite')
  importDatabase({ from: seedDb, out: dbFile, report: join(dir, 'migration_report.json') })

  const proc = Bun.spawn([process.execPath, 'src/server.ts'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      APP_KEY: process.env.APP_KEY ?? 'test-only-digisilat-bun-rewrite-0123456789abcdef',
      DB_PATH: dbFile,
      HOST: '127.0.0.1',
      PORT: '0',
      NODE_ENV: nodeEnv,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })

  let stdout = ''
  let stderr = ''
  // Bun's `ReadableStream` type is not part of this project's `lib: ["ESNext"]`
  // setup (no DOM types); the runtime object is a standard web stream.
  interface ChunkReader {
    read(): Promise<{ value?: Uint8Array; done?: boolean }>
  }
  const drain = async (stream: unknown, sink: (chunk: string) => void): Promise<void> => {
    if (!stream) return
    const reader = (stream as { getReader(): ChunkReader }).getReader()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      if (value) sink(decoder.decode(value))
    }
  }
  void drain(proc.stdout, (chunk) => (stdout += chunk))
  void drain(proc.stderr, (chunk) => (stderr += chunk))

  // The boot log carries the real (ephemeral) port: `listening on http://…:PORT`.
  const deadline = Date.now() + 20_000
  let baseUrl = ''
  while (!baseUrl && Date.now() < deadline) {
    const match = /listening on http:\/\/[^:]+:(\d+)/.exec(stdout)
    if (match) baseUrl = `http://127.0.0.1:${match[1]}`
    else await new Promise((resolve) => setTimeout(resolve, 25))
    if (proc.exitCode !== null) break
  }
  if (!baseUrl) {
    proc.kill()
    throw new Error(`server (${nodeEnv}) did not start: ${stderr || stdout}`)
  }

  return {
    baseUrl,
    stderr: () => stderr,
    stop: async () => {
      proc.kill()
      await proc.exited
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

/** A stack trace would contain a source location, an error class or a frame. */
const LEAK_PATTERNS: readonly RegExp[] = [
  /at file:\/\//,
  /\n\s+at /,
  /\.ts:\d+:\d+/,
  /\bTypeError\b/,
  /\bError:/,
  /RekapMedaliError/,
  /\bstack\b/i,
]

function expectNoStackLeak(body: string): void {
  for (const pattern of LEAK_PATTERNS) {
    expect(body).not.toMatch(pattern)
  }
}

function expectShieldHeaders(response: Response): void {
  expect(response.headers.get('x-frame-options')).toBe('DENY')
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(response.headers.get('x-xss-protection')).toBe('1; mode=block')
  expect(response.headers.get('x-download-options')).toBe('noopen')
}

describe('error pages — production mode', () => {
  let server: ServerProcess

  beforeAll(async () => {
    server = await startServerProcess('production')
  }, 30_000)

  afterAll(async () => {
    await server.stop()
    server.cleanup()
  })

  it('unknown route → 404 HTML with the legacy shape and no stack trace', async () => {
    const response = await fetch(`${server.baseUrl}/this-route-does-not-exist`)
    const body = await response.text()
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expectShieldHeaders(response)
    expect(body).toContain('<h1>404 - Not Found</h1>')
    expectNoStackLeak(body)
  })

  it('React-owned page URLs never fall into the server 404 page', async () => {
    const response = await fetch(`${server.baseUrl}/tanding/gelanggang/1/not-a-screen`)
    const body = await response.text()
    expect(body).not.toContain('<h1>404 - Not Found</h1>')
    expect(response.status).not.toBe(404)
    expectNoStackLeak(body)
  })

  it('missing row → 404 JSON for bracket-info (legacy findOrFail equivalent)', async () => {
    const response = await fetch(`${server.baseUrl}/pertandingan/bracket-info?kelas=999999`)
    const body = await response.text()
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(JSON.parse(body)).toEqual({ error: 'not found' })
    expectNoStackLeak(body)
  })

  it('uncaught 500 → generic HTML page, no stack, no internal message', async () => {
    const response = await postThrowingHandler(server.baseUrl)
    const body = await response.text()
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expectShieldHeaders(response)
    expect(body).toContain('<h1>500 - Internal Server Error</h1>')
    expect(body).not.toContain('peserta not found')
    expectNoStackLeak(body)
  })

  it('logs the unhandled error server-side (operators keep the trace)', async () => {
    const response = await postThrowingHandler(server.baseUrl)
    await response.text()
    const deadline = Date.now() + 2000
    while (!server.stderr().includes('[http] unhandled error') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    expect(server.stderr()).toContain('[http] unhandled error')
  })
})

describe('error pages — development mode', () => {
  let server: ServerProcess

  beforeAll(async () => {
    server = await startServerProcess('development')
  }, 30_000)

  afterAll(async () => {
    await server.stop()
    server.cleanup()
  })

  it('does not leak a stack trace either (the rewrite never renders traces)', async () => {
    const response = await postThrowingHandler(server.baseUrl)
    const body = await response.text()
    expect(response.status).toBe(500)
    expect(body).toContain('<h1>500 - Internal Server Error</h1>')
    expectNoStackLeak(body)
  })

  it('renders the same 404 body as production (no mode-dependent HTML)', async () => {
    const response = await fetch(`${server.baseUrl}/this-route-does-not-exist`)
    expect(await response.text()).toBe(
      '<!DOCTYPE html><html><head><meta charset="utf-8"><title>404 - Not Found' +
        '</title></head><body><h1>404 - Not Found</h1></body></html>',
    )
  })
})
