import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { join } from 'node:path'
import { config } from '../config'
import { closeDb, db, openDb, type Db } from './client'

const MIGRATIONS_FOLDER = join(config.paths.root, 'drizzle')

export function runMigrations(database: Db, migrationsFolder: string = MIGRATIONS_FOLDER): void {
  migrate(database, { migrationsFolder })
}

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
