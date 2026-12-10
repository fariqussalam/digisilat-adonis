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
