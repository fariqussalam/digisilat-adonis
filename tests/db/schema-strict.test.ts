/**
 * Schema-integrity guard.
 *
 * Every table in `drizzle/*.sql` must be declared `STRICT` (the rewrite's
 * data-integrity decision D3). `drizzle-kit generate` does not emit STRICT, so
 * the supported flow is `bun run db:generate`, which chains `strictify.ts`.
 * This test fails when a future migration is hand-generated without the chain,
 * or when the chain is removed from the script.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..', '..')
const MIGRATIONS = join(ROOT, 'drizzle')

function migrationSql(): { file: string; sql: string }[] {
  return readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => ({ file, sql: readFileSync(join(MIGRATIONS, file), 'utf8') }))
}

describe('drizzle migrations keep STRICT', () => {
  it('has at least one migration', () => {
    expect(migrationSql().length).toBeGreaterThan(0)
  })

  it('declares every CREATE TABLE as STRICT', () => {
    const offenders: string[] = []
    for (const { file, sql } of migrationSql()) {
      const statements = sql.match(/CREATE TABLE[^;]+;/g) ?? []
      for (const statement of statements) {
        if (!/\bSTRICT\b/.test(statement)) offenders.push(`${file}: ${statement.split('\n')[0]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('chains strictify in the db:generate script', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>
    }
    expect(pkg.scripts?.['db:generate']).toContain('strictify')
  })
})
