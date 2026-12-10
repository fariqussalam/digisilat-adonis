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
 * Expected cleanup (`--cleanup auto|on|off`, default auto):
 * the P1 importer intentionally drops 9 documented legacy rows, neutralises one
 * dangling reference (`kontingen#5.tournament_id`), and normalises a few enum
 * columns. For an imported DB (detected by `legacy_ref`/`tanding_penilaian`/
 * `__drizzle_migrations` or a sibling `migration_report.json`), those deltas are
 * loaded from `src/db/import.ts` (`LEGACY_CLEANUP` / `expectedCleanCounts()`)
 * and reported as `expected cleanup` skips instead of failures. Value maps and
 * label-column pairs live in `db-mapping.json#expectedCleanup`. A discrepancy
 * outside those documented deltas still fails. `--cleanup off` restores the
 * raw pre-cleanup comparison (used by the legacy-oracle self-test).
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
import { dirname, join } from 'node:path'
import { UsageError, intOption, parseArgv } from './lib/cli'
import { compareValues, toJsonSafe } from './lib/compare'
import { defaultDbDir, readJsonFile, resolveFromRepo } from './lib/fixtures'
import { buildReport, finish, setupError, useColor, type CheckResult } from './lib/report'
import { loadCleanupContract, type LegacyCleanupContract } from './adapters/services'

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
  expectedCleanup?: {
    valueMaps?: Record<string, Record<string, string>>
    labelColumns?: Record<string, string>
  }
}

type CleanupMode = 'auto' | 'on' | 'off'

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
  --cleanup <mode>       auto (default) | on | off — expected importer cleanup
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

interface CleanupContext {
  enabled: boolean
  droppedByTable: Map<string, Map<number, string>>
  droppedRows: { table: string; id: unknown; reason: string }[]
  neutralised: Map<string, unknown>
  /** Legacy table -> expected row count after documented cleanup. */
  expectedCounts: Record<string, number>
  source: string
  fallbackReason?: string
}

function emptyCleanup(): CleanupContext {
  return {
    enabled: false,
    droppedByTable: new Map(),
    droppedRows: [],
    neutralised: new Map(),
    expectedCounts: {},
    source: '(disabled)',
  }
}

function buildCleanupContext(
  contract: LegacyCleanupContract,
  expectedCleanCounts: (counts: Record<string, number>) => Record<string, number>,
  seed: SeedRows,
  source: string,
  fallbackReason?: string,
): CleanupContext {
  const seedCounts = Object.fromEntries(Object.entries(seed).map(([table, rows]) => [table, rows.length]))
  const droppedByTable = new Map<string, Map<number, string>>()
  for (const row of contract.dropped) {
    const byTable = droppedByTable.get(row.table) ?? new Map<number, string>()
    byTable.set(Number(row.id), row.reason)
    droppedByTable.set(row.table, byTable)
  }
  const neutralised = new Map<string, unknown>()
  for (const row of contract.neutralised) {
    neutralised.set(`${row.table}#${String(row.id)}#${row.column}`, row.to)
  }
  return {
    enabled: true,
    droppedByTable,
    droppedRows: [...contract.dropped],
    neutralised,
    expectedCounts: expectedCleanCounts(seedCounts),
    source,
    fallbackReason,
  }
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
  let cleanupMode: CleanupMode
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
    const cleanup = (cli.get('cleanup') ?? 'auto') as CleanupMode
    if (cleanup !== 'auto' && cleanup !== 'on' && cleanup !== 'off') {
      throw new UsageError(`--cleanup must be auto|on|off (got ${cleanup})`)
    }
    cleanupMode = cleanup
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

  // Expected-cleanup mode: only meaningful for a DB produced by the P1 importer.
  const derivedTables = ['legacy_ref', 'tanding_penilaian', 'seni_penilaian', '__drizzle_migrations']
  const importedDb =
    derivedTables.some((table) => objectNames.has(table)) ||
    existsSync(join(dirname(dbPath), 'migration_report.json'))
  const cleanupWanted = cleanupMode === 'on' || (cleanupMode === 'auto' && importedDb)
  let cleanup = emptyCleanup()
  if (cleanupWanted) {
    const contractHandle = await loadCleanupContract()
    cleanup = buildCleanupContext(
      contractHandle.contract,
      contractHandle.expectedCleanCounts,
      seed,
      contractHandle.source,
      contractHandle.fallbackReason,
    )
    notes.push(
      `expected cleanup: ${cleanup.droppedRows.length} dropped row(s), ${cleanup.neutralised.size} neutralised value(s), ` +
        `${Object.keys(mapping.expectedCleanup?.valueMaps ?? {}).length} value map(s); contract: ${cleanup.source}`,
    )
    if (cleanupMode === 'auto') {
      notes.push('expected cleanup auto-detected (importer artefacts present)')
    }
    if (cleanup.fallbackReason) {
      notes.push(
        `cleanup contract fallback used because importing src/db/import.ts failed: ${cleanup.fallbackReason}`,
      )
    }
  } else if (cleanupMode === 'off') {
    notes.push('expected cleanup disabled (--cleanup off): raw pre-cleanup comparison')
  }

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

      if (cleanup.enabled && cleanup.expectedCounts[table] === undefined) {
        checks.push({
          name: `table:${table}`,
          status: 'skip',
          detail: 'expected cleanup — legacy-only table removed from the normalised schema',
        })
        continue
      }

      const droppedForTable = cleanup.droppedByTable.get(table)
      if (cleanup.enabled && droppedForTable) {
        for (const [id, reason] of droppedForTable) {
          checks.push({
            name: `expected-cleanup:${table}[${id}]`,
            status: 'skip',
            detail: `expected cleanup — dropped: ${reason}`,
          })
        }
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

      // Label columns (e.g. raw `alasan_kemenangan` preserved beside the enum).
      // Only required in expected-cleanup mode; the legacy seed DB has no labels.
      const labelSpecs: { legacy: string; column: string; target: string }[] = []
      if (cleanup.enabled) {
        for (const [key, labelColumn] of Object.entries(mapping.expectedCleanup?.labelColumns ?? {})) {
          const dot = key.indexOf('.')
          if (dot === -1 || key.slice(0, dot) !== table) continue
          const legacyColumn = key.slice(dot + 1)
          const mapped = targetColumn(labelColumn)
          if (mapped === null) continue
          if (!actualColumns.has(mapped)) missingColumns.push(`${labelColumn}→${mapped}`)
          else labelSpecs.push({ legacy: legacyColumn, column: labelColumn, target: mapped })
        }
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
      const expectedCount = cleanup.enabled ? cleanup.expectedCounts[table]! : expectedRows.length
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
      for (const id of ids.slice(0, defaultSampleRows)) {
        if (!droppedForTable?.has(id)) chosen.push(id)
      }
      for (const id of spec.sampleIds ?? []) {
        if (expectedById.has(id) && !chosen.includes(id) && !droppedForTable?.has(id)) chosen.push(id)
      }

      for (const id of chosen) {
        const expectedRow = expectedById.get(id)!
        const selectNames = new Set([
          ...comparedColumns.map((column) => column.target),
          ...labelSpecs.map((label) => label.target),
        ])
        const select = [...selectNames].map((name) => quoteIdent(name)).join(', ')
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
          let expectedValue = expectedRow[column.legacy]
          if (cleanup.enabled) {
            const neutralKey = `${table}#${id}#${column.legacy}`
            if (cleanup.neutralised.has(neutralKey)) expectedValue = cleanup.neutralised.get(neutralKey)
            const valueMap = mapping.expectedCleanup?.valueMaps?.[`${table}.${column.legacy}`]
            if (valueMap && expectedValue !== null && expectedValue !== undefined) {
              const mappedValue = valueMap[String(expectedValue)]
              if (mappedValue !== undefined) expectedValue = mappedValue
            }
          }
          const actualValue = normaliseSqlValue(actualRow[column.target])
          const diffs = compareValues(expectedValue, actualValue, { limit: 1 })
          if (diffs.length > 0) {
            rowProblems.push(`${column.legacy}: ${diffs[0]!.message}`)
          }
        }
        if (cleanup.enabled) {
          for (const label of labelSpecs) {
            const raw = expectedRow[label.legacy]
            const expectedLabel = raw === null || raw === undefined ? null : String(raw)
            const actualLabel = normaliseSqlValue(actualRow[label.target])
            const diffs = compareValues(expectedLabel, actualLabel, { limit: 1 })
            if (diffs.length > 0) {
              rowProblems.push(`${label.column} (raw legacy label): ${diffs[0]!.message}`)
            }
          }
        }
        checks.push({
          name: `row:${table}[${id}]`,
          status: rowProblems.length === 0 ? 'pass' : 'fail',
          detail:
            rowProblems.length === 0
              ? `${comparedColumns.length} columns${labelSpecs.length > 0 ? ` + ${labelSpecs.length} label(s)` : ''} match`
              : rowProblems.join('; '),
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
