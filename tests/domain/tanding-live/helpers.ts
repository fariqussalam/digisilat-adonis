/**
 * Helpers for the P4 tanding-live suite.
 *
 * Domain tests import the golden seed into a disposable SQLite file and pass the
 * `Db` handle explicitly (same isolation model as `tests/db`/`tests/domain/seni`).
 * The page tests boot the real `src/server.ts` in a subprocess with `DB_PATH`
 * pointed at such a file, because `config.ts` resolves `DB_PATH` once per process
 * and Bun shares the module registry across test files.
 */
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importDatabase } from '../../../src/db/import'

export const REPO_ROOT = join(import.meta.dir, '..', '..', '..')
export const SEED_DB = join(REPO_ROOT, 'seed', 'digisilat.seed.sqlite')
export const APP_KEY = 'test-only-digisilat-bun-rewrite-0123456789abcdef'

export interface TempApp {
  dir: string
  dbFile: string
  reportFile: string
  close(): void
}

/** Import the golden seed into a disposable database file. */
export function createTempApp(): TempApp {
  const dir = mkdtempSync(join(tmpdir(), 'digisilat-tanding-live-'))
  const dbFile = join(dir, 'digisilat.sqlite')
  const reportFile = join(dir, 'migration_report.json')
  importDatabase({ from: SEED_DB, out: dbFile, report: reportFile })
  return {
    dir,
    dbFile,
    reportFile,
    close() {
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** Read-only raw connection (DB-effect assertions). */
export function openReadOnly(dbFile: string): Database {
  return new Database(dbFile, { readonly: true })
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

/* ------------------------------------------------------------------------- */
/* Subprocess server + session                                                */
/* ------------------------------------------------------------------------- */

export interface RunningServer {
  baseUrl: string
  port: number
  stop(): Promise<void>
}

/** Boot the real app on a random port against `dbFile`. */
export async function startTandingServer(dbFile: string): Promise<RunningServer> {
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

    for (let poll = 0; poll < 120; poll++) {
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
  throw lastError ?? new Error('could not start the tanding test server')
}

export interface Session {
  token: string
  cookie: string
}

/** Ask `GET /api/v2/csrf` for the CSRF token + signed cookie. */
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

/** Urlencoded POST with `_csrf`, redirects not followed (assert the 302). */
export function postForm(
  baseUrl: string,
  path: string,
  session: Session,
  fields: Record<string, string>,
): Promise<Response> {
  const params = new URLSearchParams()
  params.append('_csrf', session.token)
  for (const [key, value] of Object.entries(fields)) params.append(key, value)
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      cookie: session.cookie,
    },
    body: params.toString(),
  })
}

/** `Location` of a 302 as path (+query). */
export function redirectPath(response: Response): string {
  const location = response.headers.get('location')
  if (location === null) return ''
  const url = new URL(location, 'http://127.0.0.1')
  return `${url.pathname}${url.search}`
}
