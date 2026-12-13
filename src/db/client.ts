import { Database } from 'bun:sqlite'
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { config } from '../config'
import { schema, type Schema } from './schema'

export type Db = BunSQLiteDatabase<Schema>

export interface DatabaseHandle {
  client: Database
  db: Db
}

function applyPragmas(client: Database, file: string): void {
  if (file !== ':memory:') {
    client.exec('PRAGMA journal_mode = WAL;')
  }
  client.exec('PRAGMA foreign_keys = ON;')
  client.exec('PRAGMA busy_timeout = 5000;')
}

export function openDatabase(file: string = config.paths.dbFile): DatabaseHandle {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const client = new Database(file, { create: true })
  applyPragmas(client, file)
  const db = drizzle(client, { schema })
  return { client, db }
}

let handle: DatabaseHandle | null = null

export function openDb(): DatabaseHandle {
  handle ??= openDatabase()
  return handle
}

export function db(): Db {
  return openDb().db
}

export function client(): Database {
  return openDb().client
}

export function transaction<T>(fn: (tx: Db) => T): T {
  return db().transaction(fn)
}

export function closeDb(): void {
  if (!handle) return
  try {
    handle.client.close()
  } finally {
    handle = null
  }
}
