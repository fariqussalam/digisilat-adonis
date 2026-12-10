/**
 * Post-process drizzle-kit's generated SQL to make every table `STRICT`.
 *
 * drizzle-orm 0.45 has no STRICT table option, but audit 02 §10.1/§10.2 requires
 * STRICT tables (declared affinity actually enforced). `drizzle-kit generate`
 * therefore produces normal tables; run this once after generating:
 *
 *   bunx drizzle-kit generate
 *   bun src/db/strictify.ts
 *
 * The migrations are immutable once committed; this only rewrites newly
 * generated `CREATE TABLE …);` statements that are missing `STRICT`.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const DEFAULT_MIGRATIONS_DIR = join(import.meta.dir, '..', '..', 'drizzle')

/** Append STRICT to every plain CREATE TABLE statement in `sql`. */
export function strictifySql(sql: string): { sql: string; patched: number } {
  let patched = 0
  // drizzle-kit separates statements with `--> statement-breakpoint`; table
  // bodies end with a column-0 `);` on its own line.
  const output = sql.replace(/(^|\n)(CREATE TABLE\b[\s\S]*?)\n\);(?=\s*(?:--> statement-breakpoint|$))/g, (match, prefix: string, body: string) => {
    if (/\bSTRICT\s*$/.test(body.trimEnd())) return match
    patched++
    return `${prefix}${body}\n) STRICT;`
  })
  return { sql: output, patched }
}

export function strictifyMigrations(directory: string = DEFAULT_MIGRATIONS_DIR): number {
  let total = 0
  for (const name of readdirSync(directory).filter((file) => file.endsWith('.sql')).sort()) {
    const path = join(directory, name)
    const original = readFileSync(path, 'utf8')
    const { sql, patched } = strictifySql(original)
    if (patched > 0) {
      writeFileSync(path, sql)
      total += patched
      console.log(`[db:strictify] ${name}: ${patched} table(s) marked STRICT`)
    }
  }
  console.log(total === 0 ? '[db:strictify] all generated tables already STRICT' : `[db:strictify] patched ${total} table(s)`)
  return total
}

if (import.meta.main) {
  try {
    const directory = process.argv[2] ? join(process.cwd(), process.argv[2]) : DEFAULT_MIGRATIONS_DIR
    strictifyMigrations(directory)
  } catch (error) {
    console.error('[db:strictify] failed:', error)
    process.exit(1)
  }
}
