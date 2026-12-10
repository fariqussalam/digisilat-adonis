#!/usr/bin/env bun
/**
 * DB parity: compare a SQLite database against the golden legacy seed rows
 * (`fixtures/legacy/db/seed.json`) without requiring identical schemas.
 *
 *   bun scripts/verify/db-parity.ts --db fixtures/legacy/db/digisilat.seed.sqlite
 *   bun scripts/verify/db-parity.ts --db data/digisilat.sqlite --json
 *   bun scripts/verify/db-parity.ts --db data/digisilat.sqlite --mapping scripts/verify/db-mapping.json
 *
 * What is compared, per seeded table:
 *   - table presence (missing is a failure unless the mapping marks it optional)
 *   - required columns (legacy column -> new column via the mapping)
 *   - total row count
 *   - sampled rows by id (first N ids + mapping `sampleIds`), column by column
 *
 * Plus `PRAGMA integrity_check` and `PRAGMA foreign_key_check`.
 *
 * The new schema is normalised (score blobs -> rows, bracket tables folded
 * into columns), so the comparison is configurable: `scripts/verify/db-mapping.json`
 * maps tables/columns and can mark legacy-only tables optional. It never
 * silences a row-count or sampled-row mismatch, and the shipped defaults only
 * relax things that are intentionally normalised (documented in the file).
 *
 * FK policy (`--fk-policy`):
 *   auto   (default) strict for a normal DB, but tolerates the 6 documented
 *          dangling FKs in the legacy seed DB itself (file sha256 matches
 *          fixtures/legacy/db/meta.json), which is what the self-test needs.
 *   strict fail on any violation · warn always tolerate (reported) · skip.
 *
 * Exit codes: 0 match · 1 mismatch · 2 setup error (DB/seed/mapping missing).
 */

import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { UsageError, intOption, parseArgv } from './lib/cli'
import { compareValues, toJsonSafe } from './lib/compare'
import { defaultDbDir, readJsonFile, resolveFromRepo } from './lib/fixtures'
import { buildReport, finish, setupError, useColor, type CheckResult } from './lib/report'

interface TableMapping {
  target?: string
  columns?: Record<string, string | null>
  ignoreColumns?: string[]
  sampleIds?: number[]
  required?: boolean
  note?: string
}

interface DbMappingFile {
  defaults?: { required?: boolean; sampleRows?: number }
  tables?: Record<string, TableMapping>
}

interface SeedMeta {
  seed_sha256?: string
  integrity_check?: string
}

type SeedRows = Record<string, Record<string, unknown>[]>

const FK_POLICIES = ['auto', 'strict', 'warn', 'skip'] as const
type FkPolicy = (typeof FK_POLICIES)[number]

function usage(): string {
  return `Usage: bun scripts/verify/db-parity.ts [options]

Options:
  --db <path>            SQLite DB to check (default data/digisilat.sqlite, DB_PATH env)
  --seed <path>          Golden seed rows (default fixtures/legacy/db/seed.json)
  --mapping <path|none>  Table/column mapping JSON (default scripts/verify/db-mapping.json)
  --fk-policy <policy>   auto (default) | strict | warn | skip
  --sample-rows <n>      Deterministic first-ids sample per table (default 3)
  --json                 Machine-readable report on stdout
  --diff                 Print sampled-row differences with full values
  --verbose              Print passing checks too`
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function sha256File(path: string): string {
  return createHash('sha256').update(new Uint8Array(readFileSync(path))).digest('hex')
}

/** bun:sqlite may hand back BigInt; Drizzle may hand back booleans/Dates. */
function normaliseSqlValue(value: unknown): unknown {
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'bigint') return toJsonSafe(value)
  if (value instanceof Date) return toJsonSafe(value)
  return value
}

async function main(): Promise<void> {
  const cli = parseArgv(process.argv.slice(2))
  if (cli.has('help')) {
    process.stdout.write(`${usage()}\n`)
    process.exit(0)
  }

  const startedAt = new Date().toISOString()
  const json = cli.has('json')
  const diff = cli.has('diff')
  const verbose = cli.has('verbose')
  const color = useColor()

  let dbPath: string
  let seedPath: string
  let mappingPath: string | null
  let fkPolicy: FkPolicy
  let sampleRows: number
  try {
    dbPath = resolveFromRepo(cli.getOrEnv('db', 'DB_PATH') ?? 'data/digisilat.sqlite')
    seedPath = resolveFromRepo(cli.get('seed') ?? join(defaultDbDir(), 'seed.json'))
    const mappingArg = cli.get('mapping') ?? 'scripts/verify/db-mapping.json'
    mappingPath = mappingArg === 'none' ? null : resolveFromRepo(mappingArg)
    const policy = (cli.get('fk-policy') ?? 'auto') as FkPolicy
    if (!FK_POLICIES.includes(policy)) {
      throw new UsageError(`--fk-policy must be one of ${FK_POLICIES.join('|')} (got ${policy})`)
    }
    fkPolicy = policy
    sampleRows = intOption(cli, 'sample-rows', 3, 0, 50)
  } catch (error) {
    if (error instanceof UsageError) setupError('db-parity', '', error.message, { json })
    throw error
  }

  if (!existsSync(dbPath)) {
    setupError('db-parity', dbPath, `database not found: ${dbPath}`, {
      json,
      notes: ['create it with `bun run db:seed` (or point --db at fixtures/legacy/db/digisilat.seed.sqlite)'],
    })
  }

  let seed: SeedRows
  try {
    seed = await readJsonFile<SeedRows>(seedPath)
    if (seed === null || typeof seed !== 'object' || Array.isArray(seed)) {
      throw new Error(`${seedPath}: expected an object of table -> rows`)
    }
  } catch (error) {
    setupError('db-parity', dbPath, (error as Error).message, { json })
  }

  let mapping: DbMappingFile = { defaults: {}, tables: {} }
  if (mappingPath) {
    if (!existsSync(mappingPath)) {
      setupError('db-parity', dbPath, `mapping file not found: ${mappingPath}`, { json })
    }
    try {
      mapping = await readJsonFile<DbMappingFile>(mappingPath)
    } catch (error) {
      setupError('db-parity', dbPath, (error as Error).message, { json })
    }
    if (mapping === null || typeof mapping !== 'object') {
      setupError('db-parity', dbPath, `${mappingPath}: expected a JSON object`, { json })
    }
  }

  const defaultRequired = mapping.defaults?.required ?? true
  const defaultSampleRows = mapping.defaults?.sampleRows ?? sampleRows
  const tableMappings = mapping.tables ?? {}

  let db: Database
  try {
    db = new Database(dbPath, { readonly: true })
    db.query('SELECT COUNT(*) FROM sqlite_master').get()
  } catch (error) {
    setupError('db-parity', dbPath, `cannot open SQLite database: ${(error as Error).message}`, { json })
  }

  const checks: CheckResult[] = []
  const notes: string[] = [
    `database: ${dbPath}`,
    `seed:     ${seedPath}`,
    `mapping:  ${mappingPath ?? '(identity, disabled)'}`,
    `fk policy: ${fkPolicy}`,
  ]
  const tolerated: string[] = []

  const objectNames = new Set(
    (db.query("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'").all() as {
      name: string
    }[]).map((row) => row.name),
  )

  try {
    for (const table of Object.keys(seed).sort()) {
      const expectedRows = seed[table]!
      const spec = tableMappings[table] ?? {}
      const target = spec.target ?? table
      const required = spec.required ?? defaultRequired
      const note = spec.note

      if (!objectNames.has(target)) {
        checks.push({
          name: `table:${table}`,
          status: required ? 'fail' : 'skip',
          detail: required
            ? `missing table ${JSON.stringify(target)}${note ? ` — ${note}` : ''}`
            : `optional table ${JSON.stringify(target)} not present${note ? ` — ${note}` : ''}`,
        })
        continue
      }

      const actualColumns = new Set(
        (db.query(`PRAGMA table_info(${quoteIdent(target)})`).all() as { name: string }[]).map(
          (row) => row.name,
        ),
      )

      const columnOverrides = spec.columns ?? {}
      const ignoredColumns = new Set(spec.ignoreColumns ?? [])
      for (const [legacy, mapped] of Object.entries(columnOverrides)) {
        if (mapped === null) ignoredColumns.add(legacy)
      }
      const targetColumn = (legacyColumn: string): string | null => {
        if (ignoredColumns.has(legacyColumn)) return null
        return columnOverrides[legacyColumn] ?? legacyColumn
      }

      // Required columns, derived from the seed rows themselves.
      const legacyColumns = expectedRows.length > 0 ? Object.keys(expectedRows[0]!) : []
      const missingColumns: string[] = []
      const comparedColumns: { legacy: string; target: string }[] = []
      for (const legacyColumn of legacyColumns) {
        const mapped = targetColumn(legacyColumn)
        if (mapped === null) {
          tolerated.push(`${table}.${legacyColumn}`)
          continue
        }
        if (!actualColumns.has(mapped)) missingColumns.push(`${legacyColumn}→${mapped}`)
        else comparedColumns.push({ legacy: legacyColumn, target: mapped })
      }
      if (missingColumns.length > 0) {
        checks.push({
          name: `columns:${table}`,
          status: 'fail',
          detail: `missing column(s) on ${target}: ${missingColumns.join(', ')}`,
        })
      } else {
        checks.push({
          name: `columns:${table}`,
          status: 'pass',
          detail: `${comparedColumns.length} mapped column(s) present`,
        })
      }

      // Row count.
      const actualCount = Number(
        (db.query(`SELECT COUNT(*) AS c FROM ${quoteIdent(target)}`).get() as { c: number }).c,
      )
      const expectedCount = expectedRows.length
      checks.push({
        name: `row-count:${table}`,
        status: actualCount === expectedCount ? 'pass' : 'fail',
        detail:
          actualCount === expectedCount
            ? `${actualCount} rows`
            : `${actualCount} rows != expected ${expectedCount}`,
      })

      // Deterministic sampled rows: lowest ids + mapping sampleIds.
      if (comparedColumns.length === 0 || expectedRows.length === 0) continue
      const hasId = expectedRows.every((row) => typeof row.id === 'number')
      if (!hasId) {
        checks.push({
          name: `samples:${table}`,
          status: 'skip',
          detail: 'seed rows have no numeric id; row sampling skipped',
        })
        continue
      }
      const idColumn = comparedColumns.find((column) => column.legacy === 'id')?.target
      if (!idColumn) {
        checks.push({
          name: `samples:${table}`,
          status: 'skip',
          detail: 'mapped seed columns do not include id; row sampling skipped',
        })
        continue
      }
      const expectedById = new Map(expectedRows.map((row) => [Number(row.id), row]))
      const ids = [...expectedById.keys()].sort((a, b) => a - b)
      const chosen: number[] = []
      for (const id of ids.slice(0, defaultSampleRows)) chosen.push(id)
      for (const id of spec.sampleIds ?? []) if (expectedById.has(id) && !chosen.includes(id)) chosen.push(id)

      for (const id of chosen) {
        const expectedRow = expectedById.get(id)!
        const select = comparedColumns.map((column) => `${quoteIdent(column.target)}`).join(', ')
        const actualRow = db
          .query(`SELECT ${select} FROM ${quoteIdent(target)} WHERE ${quoteIdent(idColumn)} = ?`)
          .get(id) as Record<string, unknown> | null
        if (actualRow === null) {
          checks.push({
            name: `row:${table}[${id}]`,
            status: 'fail',
            detail: 'expected row is missing',
          })
          continue
        }

        const rowProblems: string[] = []
        for (const column of comparedColumns) {
          const expectedValue = expectedRow[column.legacy]
          const actualValue = normaliseSqlValue(actualRow[column.target])
          const diffs = compareValues(expectedValue, actualValue, { limit: 1 })
          if (diffs.length > 0) {
            rowProblems.push(`${column.legacy}: ${diffs[0]!.message}`)
          }
        }
        checks.push({
          name: `row:${table}[${id}]`,
          status: rowProblems.length === 0 ? 'pass' : 'fail',
          detail: rowProblems.length === 0 ? `${comparedColumns.length} columns match` : rowProblems.join('; '),
          diff: diff && rowProblems.length > 0 ? rowProblems.join('\n') : undefined,
        })
      }
    }

    // Integrity.
    const integrityRows = db.query('PRAGMA integrity_check').all() as { integrity_check: string }[]
    const integrity = integrityRows.map((row) => row.integrity_check)
    const integrityOk = integrity.length === 1 && integrity[0] === 'ok'
    checks.push({
      name: 'pragma:integrity_check',
      status: integrityOk ? 'pass' : 'fail',
      detail: integrityOk ? 'ok' : integrity.join('; '),
    })

    // Foreign keys.
    let policy: FkPolicy = fkPolicy
    let legacySeedDb = false
    if (policy === 'auto') {
      try {
        const meta = await readJsonFile<SeedMeta>(join(defaultDbDir(), 'meta.json'))
        if (meta.seed_sha256 && sha256File(dbPath) === meta.seed_sha256) {
          legacySeedDb = true
          policy = 'warn'
        } else {
          policy = 'strict'
        }
      } catch {
        policy = 'strict'
      }
    }

    if (policy === 'skip') {
      checks.push({ name: 'pragma:foreign_key_check', status: 'skip', detail: 'skipped by --fk-policy=skip' })
    } else {
      const violations = db.query('PRAGMA foreign_key_check').all() as {
        table: string
        rowid: number
        parent: string
        fkid: number
      }[]
      const sample = violations
        .slice(0, 8)
        .map((row) => `${row.table}#${row.rowid}→${row.parent}`)
        .join(', ')
      if (violations.length === 0) {
        checks.push({ name: 'pragma:foreign_key_check', status: 'pass', detail: 'no dangling references' })
      } else if (policy === 'strict') {
        checks.push({
          name: 'pragma:foreign_key_check',
          status: 'fail',
          detail: `${violations.length} dangling reference(s): ${sample}${violations.length > 8 ? ', …' : ''}`,
        })
      } else {
        checks.push({
          name: 'pragma:foreign_key_check',
          status: 'pass',
          detail: `${violations.length} known violation(s) tolerated (${legacySeedDb ? 'legacy seed DB' : '--fk-policy=warn'}): ${sample}`,
        })
        notes.push(
          legacySeedDb
            ? 'foreign_key_check: the golden legacy seed DB contains 6 documented dangling references (hard-deleted tournament #3 rows, docs/audit/02 §9); tolerated for the oracle self-test, strict for any other DB.'
            : 'foreign_key_check: violations tolerated because --fk-policy=warn (reported above).',
        )
      }
    }
  } finally {
    db.close()
  }

  if (tolerated.length > 0) {
    notes.push(`columns intentionally not compared (mapping): ${[...new Set(tolerated)].sort().join(', ')}`)
  }
  if (mappingPath) {
    const optional = Object.entries(tableMappings)
      .filter(([, spec]) => spec.required === false)
      .map(([table]) => table)
      .sort()
    if (optional.length > 0) notes.push(`optional tables: ${optional.join(', ')}`)
  }

  const report = buildReport({
    suite: 'db-parity',
    target: dbPath,
    startedAt,
    checks,
    notes,
  })
  finish(report, { json, diff, verbose, color })
}

main().catch((error) => {
  process.stderr.write(`db-parity: unexpected error\n${(error as Error).stack ?? error}\n`)
  process.exit(2)
})
