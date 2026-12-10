/**
 * Shared helpers for the data-layer test suite.
 *
 * Every test file imports the golden seed into its OWN temp SQLite file, so the
 * suite is order-independent and never touches `data/digisilat.sqlite`.
 */
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type DatabaseHandle } from '../../src/db/client'
import { importDatabase, type ImportResult } from '../../src/db/import'

export interface TempImport {
  dir: string
  dbFile: string
  reportFile: string
  result: ImportResult
  handle: DatabaseHandle
  close(): void
}

export function importSeedIntoTemp(): TempImport {
  const dir = mkdtempSync(join(tmpdir(), 'digisilat-db-'))
  const dbFile = join(dir, 'digisilat.sqlite')
  const reportFile = join(dir, 'migration_report.json')
  const result = importDatabase({ from: seedDbPath(), out: dbFile, report: reportFile })
  const handle = openDatabase(dbFile)
  return {
    dir,
    dbFile,
    reportFile,
    result,
    handle,
    close() {
      try {
        handle.client.close()
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  }
}

export function repoRoot(): string {
  return join(import.meta.dir, '..', '..')
}

export function fixturesRoot(): string {
  return join(repoRoot(), 'fixtures', 'legacy')
}

export function seedDbPath(): string {
  return join(fixturesRoot(), 'db', 'digisilat.seed.sqlite')
}

export function readJson<T = unknown>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

export function serviceFixture<T = unknown>(name: string): T {
  return readJson<T>(join(fixturesRoot(), 'services', `${name}.json`))
}

export function socketFixture<T = unknown>(name: string): T {
  return readJson<T>(join(fixturesRoot(), 'socket', `${name}.json`))
}

export interface LegacyMeta {
  table_counts: Record<string, number>
  migrations_applied: number
  integrity_check: string
}

export function legacyMeta(): LegacyMeta {
  return readJson<LegacyMeta>(join(fixturesRoot(), 'db', 'meta.json'))
}

/**
 * The capture harness masks timestamps produced *during* a capture run
 * (`20(25..39)-…`) to `__CAPTURE_TIME__` so fixtures stay byte-stable. Tests must
 * reproduce that single masking rule — nothing else is normalised. Seeded 2021
 * timestamps are part of the contract and are left untouched.
 */
export function maskCaptureTimes(value: unknown): unknown {
  if (typeof value === 'string') {
    return /^20(2[5-9]|[3-9]\d)-\d\d-\d\d[T ]/.test(value) ? '__CAPTURE_TIME__' : value
  }
  if (Array.isArray(value)) return value.map(maskCaptureTimes)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, maskCaptureTimes(entry)]))
  }
  return value
}
