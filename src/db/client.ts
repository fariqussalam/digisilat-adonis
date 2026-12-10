/**
 * Runtime SQLite handle.
 *
 * One `bun:sqlite` connection per process (the legacy app was single-process
 * too), opened from `config.paths.dbFile` with the pragmas the legacy app
 * *should* have had (audit 02 §9):
 *
 *   - `journal_mode = WAL`      — readers do not block the scoring writes.
 *   - `foreign_keys = ON`       — the schema's FKs are real, not decorative.
 *   - `busy_timeout = 5000`     — socket handlers and page renders share a file.
 *
 * `db()` returns the typed Drizzle handle. `transaction()` is the ONLY blessed
 * way to write more than one row (score inserts, draw replacement, brackets):
 * the legacy lost-update race is fixed by doing read-modify-write inside one
 * SQLite transaction.
 */
import { Database } from 'bun:sqlite'
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { config } from '../config'
import { schema, type Schema } from './schema'

/* ------------------------------------------------------------------------- */
/* Opt-in SQL statement counter (performance work only — OFF by default)      */
/* ------------------------------------------------------------------------- */

/**
 * `PERF_SQL_COUNT=1` wraps the raw `bun:sqlite` handle so every statement
 * *execution* is counted. It exists for `scripts/verify/perf.ts` and the
 * performance regression tests (see `docs/PERFORMANCE.md`); when the env flag is
 * absent the wrapper is not installed at all, so the production path has zero
 * indirection.
 *
 * Drizzle prepares one `bun:sqlite` statement per query and executes it once
 * (drizzle-orm 0.45 `SQLiteBunSession.prepareQuery`), so statement executions
 * equal SQL round-trips. Raw `client.exec()` calls count as one statement too.
 */
const SQL_COUNT_ENABLED = process.env.PERF_SQL_COUNT === '1'

const COUNTED_METHODS = new Set(['run', 'get', 'all', 'values', 'iterate'])

let statementCount = 0
let execCount = 0

/** True when `PERF_SQL_COUNT=1` was set before the module was imported. */
export function sqlCounterEnabled(): boolean {
  return SQL_COUNT_ENABLED
}

/** Statements executed since the last reset (or process start). */
export function sqlStatementCount(): number {
  return statementCount
}

/** `exec()` calls (DDL / PRAGMA / multi-statement) since the last reset. */
export function sqlExecCount(): number {
  return execCount
}

/** Reset both counters (measure one request at a time). */
export function resetSqlStatementCount(): void {
  statementCount = 0
  execCount = 0
}

function instrumentDatabase(client: Database): void {
  if (!SQL_COUNT_ENABLED) return

  const originalPrepare = client.prepare.bind(client)
  // Drizzle stores the returned statement and calls `.get()/.all()/.run()` on
  // it. The proxy binds the native methods to the real statement (`this` must
  // not be the proxy) and bumps the counter for the executing methods only.
  const instrumentedPrepare = (...args: Parameters<Database['prepare']>) => {
    const statement = originalPrepare(...args)
    return new Proxy(statement, {
      get(target, property) {
        const value = Reflect.get(target, property, target)
        if (typeof value !== 'function') return value
        if (typeof property === 'string' && COUNTED_METHODS.has(property)) {
          return (...callArgs: unknown[]) => {
            statementCount++
            return (value as (...a: unknown[]) => unknown).apply(target, callArgs)
          }
        }
        return (value as (...a: unknown[]) => unknown).bind(target)
      },
    })
  }
  client.prepare = instrumentedPrepare as Database['prepare']

  const originalExec = client.exec.bind(client)
  client.exec = ((sql: string) => {
    execCount++
    statementCount++
    return originalExec(sql)
  }) as Database['exec']
}

export type Db = BunSQLiteDatabase<Schema>

export interface DatabaseHandle {
  /** Raw `bun:sqlite` connection (for PRAGMA / checks / rare raw SQL). */
  client: Database
  /** Typed Drizzle handle over the same connection. */
  db: Db
}

function applyPragmas(client: Database, file: string): void {
  // `:memory:` ignores WAL; everything else uses the legacy-compatible file DB.
  if (file !== ':memory:') {
    client.exec('PRAGMA journal_mode = WAL;')
  }
  client.exec('PRAGMA foreign_keys = ON;')
  client.exec('PRAGMA busy_timeout = 5000;')
}

/**
 * Open (or create) a database and configure it. Used by the app singleton and
 * by the importer/tests, which need a disposable file.
 */
export function openDatabase(file: string = config.paths.dbFile): DatabaseHandle {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const client = new Database(file, { create: true })
  applyPragmas(client, file)
  instrumentDatabase(client)
  const db = drizzle(client, { schema })
  return { client, db }
}

let handle: DatabaseHandle | null = null

/** Shared app connection (lazily opened). */
export function openDb(): DatabaseHandle {
  handle ??= openDatabase()
  return handle
}

/** Typed Drizzle handle for the shared connection. */
export function db(): Db {
  return openDb().db
}

/** Raw `bun:sqlite` connection for the shared handle (PRAGMA / checks). */
export function client(): Database {
  return openDb().client
}

/**
 * Run `fn` inside a single write transaction on the shared connection.
 * Nested calls are supported by Drizzle (savepoints).
 */
export function transaction<T>(fn: (tx: Db) => T): T {
  return db().transaction(fn)
}

/** Close the shared connection (tests / graceful shutdown). */
export function closeDb(): void {
  if (!handle) return
  try {
    handle.client.close()
  } finally {
    handle = null
  }
}
