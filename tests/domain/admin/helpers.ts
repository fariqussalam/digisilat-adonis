/**
 * Helpers for the Phase 2 admin test suite.
 *
 * Two levels of isolation:
 *  - `createTempApp()` imports the golden seed into an own temp SQLite file and
 *    returns a handle for the domain-level tests (they call `src/domain/*`
 *    directly with that `Db`, exactly like `tests/db` does),
 *  - `startAdminServer()` boots the real `src/server.ts` in a **subprocess**
 *    with `DB_PATH` pointed at such a temp file. That is the only way to give
 *    the app a different database from other test files: `config.ts` resolves
 *    `DB_PATH` once per process, and Bun shares one module registry across test
 *    files.
 */
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importDatabase, type ImportResult } from '../../../src/db/import'
import { openDatabase, type DatabaseHandle } from '../../../src/db/client'

export const REPO_ROOT = join(import.meta.dir, '..', '..', '..')
export const FIXTURES_ROOT = join(REPO_ROOT, 'legacy', 'fixtures')
export const SEED_DB = join(REPO_ROOT, 'seed', 'digisilat.seed.sqlite')

export interface TempApp {
  dir: string
  dbFile: string
  reportFile: string
  result: ImportResult
  handle: DatabaseHandle
  close(): void
}

/** Import the golden seed into a disposable database (+ open a Drizzle handle). */
export function createTempApp(): TempApp {
  const dir = mkdtempSync(join(tmpdir(), 'digisilat-admin-'))
  const dbFile = join(dir, 'digisilat.sqlite')
  const reportFile = join(dir, 'migration_report.json')
  const result = importDatabase({ from: SEED_DB, out: dbFile, report: reportFile })
  const handle = openDatabase(dbFile)
  return {
    dir,
    dbFile,
    reportFile,
    result,
    handle,
    close() {
      try {
        handle.client.close()
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  }
}

/** Read-only raw connection (for DB-effect assertions). */
export function openReadOnly(dbFile: string): Database {
  return new Database(dbFile, { readonly: true })
}

export function queryAll<T = Record<string, unknown>>(
  dbFile: string,
  sql: string,
  ...params: (string | number | null)[]
): T[] {
  const db = openReadOnly(dbFile)
  try {
    return db.query(sql).all(...params) as T[]
  } finally {
    db.close()
  }
}

export function queryOne<T = Record<string, unknown>>(
  dbFile: string,
  sql: string,
  ...params: (string | number | null)[]
): T | null {
  const db = openReadOnly(dbFile)
  try {
    return (db.query(sql).get(...params) as T | null) ?? null
  } finally {
    db.close()
  }
}

export function execWrite(dbFile: string, sql: string, ...params: (string | number | null)[]): void {
  const db = new Database(dbFile)
  try {
    db.query(sql).run(...params)
  } finally {
    db.close()
  }
}

/* ------------------------------------------------------------------------- */
/* Subprocess server + session                                                */
/* ------------------------------------------------------------------------- */

export interface AdminServer {
  baseUrl: string
  port: number
  stop(): Promise<void>
}

const APP_KEY = 'test-only-digisilat-bun-rewrite-0123456789abcdef'

/**
 * Boot the real app on a random port against `dbFile`. Retries another port when
 * the bind fails, and fails loudly after ~10 s of no successful request.
 */
export async function startAdminServer(dbFile: string): Promise<AdminServer> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 5; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 20000)
    const baseUrl = `http://127.0.0.1:${port}`
    const proc = Bun.spawn(['bun', 'src/server.ts'], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        DB_PATH: dbFile,
        APP_KEY,
        NODE_ENV: 'test',
        TZ: 'Asia/Jakarta',
      },
      stdout: 'ignore',
      stderr: 'ignore',
    })

    let exited = false
    void proc.exited.then(() => {
      exited = true
    })

    for (let poll = 0; poll < 100; poll++) {
      if (exited) break
      try {
        // The API bootstrap is always available; page GETs need the SPA build.
        const response = await fetch(`${baseUrl}/api/v2/csrf`)
        if (response.status === 200) {
          return {
            baseUrl,
            port,
            async stop() {
              proc.kill()
              await proc.exited
            },
          }
        }
      } catch {
        // Not listening yet.
      }
      await Bun.sleep(100)
    }

    proc.kill()
    await proc.exited
    lastError = new Error(`server did not start on :${port}`)
  }
  throw lastError ?? new Error('could not start the admin test server')
}

export interface Session {
  token: string
  cookie: string
}

/** Ask `GET /api/v2/csrf` for the CSRF token + signed cookie (`csrf-secret`). */
export async function openSession(baseUrl: string): Promise<Session> {
  const response = await fetch(`${baseUrl}/api/v2/csrf`)
  const body = (await response.json()) as { data: { token: string } }
  const token = body.data.token
  if (!token) throw new Error('CSRF token not returned')

  const cookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? '']
  const cookie = cookies
    .filter(Boolean)
    .map((value) => value.split(';')[0])
    .join('; ')

  return { token, cookie }
}

type FormFields = Record<string, string> | [string, string][]

function encodeFields(fields: FormFields, csrf: string): string {
  const params = new URLSearchParams()
  params.append('_csrf', csrf)
  if (Array.isArray(fields)) {
    for (const [key, value] of fields) params.append(key, value)
  } else {
    for (const [key, value] of Object.entries(fields)) params.append(key, value)
  }
  return params.toString()
}

/** Urlencoded POST with `_csrf`, no redirect following (we assert the 302/Location). */
export function postForm(
  baseUrl: string,
  path: string,
  session: Session,
  fields: FormFields,
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      cookie: session.cookie,
    },
    body: encodeFields(fields, session.token),
  })
}

/** Multipart POST with `_csrf` plus one image file (tournament logo upload). */
export function postMultipart(
  baseUrl: string,
  path: string,
  session: Session,
  fields: Record<string, string>,
  file: { field: string; filename: string; bytes: Uint8Array; type: string },
): Promise<Response> {
  const form = new FormData()
  form.append('_csrf', session.token)
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  // `lib` is ESNext (no DOM typings); cast keeps the Bun File runtime path.
  form.append(file.field, new File([file.bytes as unknown as ArrayBuffer], file.filename, { type: file.type }))
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie: session.cookie },
    body: form,
  })
}

/** 8-byte PNG signature (enough: the controller only checks the image MIME). */
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** The path (+query) of a 302 response's `Location` header. */
export function redirectPath(response: Response): string {
  const location = response.headers.get('location')
  if (location === null) return ''
  const url = new URL(location, 'http://127.0.0.1')
  return `${url.pathname}${url.search}`
}
