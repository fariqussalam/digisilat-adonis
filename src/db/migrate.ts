import { ensureBracketTemplates } from './brackets'
/**
 * `bun run db:migrate` — apply the Drizzle migrations in `drizzle/`.
 *
 * The tanding/seni scores, brackets and draws all rely on the schema in
 * `drizzle/0000_*.sql`; this runner is idempotent (Drizzle's
 * `__drizzle_migrations` ledger) and is also called by the importer and the
 * test suite against disposable DB files.
 */
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { join } from 'node:path'
import { config } from '../config'
import { closeDb, db, openDb, type Db } from './client'

export const MIGRATIONS_FOLDER = join(config.paths.root, 'drizzle')

/** Apply every pending migration to an already-open Drizzle handle. */
export function runMigrations(database: Db, migrationsFolder: string = MIGRATIONS_FOLDER): void {
  migrate(database, { migrationsFolder })
  ensureBracketTemplates(database)
}

/** CLI entry: migrate the configured `config.paths.dbFile`. */
export function main(): void {
  const { client } = openDb()
  runMigrations(db())
  const applied = client
    .query<{ n: number }, []>('SELECT count(*) AS n FROM __drizzle_migrations')
    .get()?.n
  const tables = client
    .query<{ n: number }, []>(
      "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'",
    )
    .get()?.n
  console.log(
    `[db:migrate] ${config.paths.dbFile} — ${applied ?? 0} migration(s) applied, ${tables ?? 0} tables`,
  )
  closeDb()
}

if (import.meta.main) {
  try {
    main()
  } catch (error) {
    console.error('[db:migrate] failed:', error)
    process.exit(1)
  }
}
