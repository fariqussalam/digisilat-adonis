#!/usr/bin/env bun
/**
 * Service-level parity: re-run the 9 legacy service fixtures against the NEW
 * app's domain functions (via `adapters/services.ts`) and deep-compare JSON.
 *
 *   bun scripts/verify/service-parity.ts
 *   bun scripts/verify/service-parity.ts --adapter src/domain/repos.ts --diff
 *   bun scripts/verify/service-parity.ts --tournament-id 5 --fixtures tanding-pertandingan-data-13
 *
 * Exit codes: 0 all match · 1 mismatch · 2 NOT-READY (pending P3 composer /
 * replay hooks) or setup error. A genuinely absent adapter still reports the
 * contract and exits 2 without crashing.
 *
 * ============================ STATE REPLAY =============================
 * `tanding-pertandingan-data-13` was captured AFTER the two mutating socket
 * scenarios (`kontrol-ronde` → ronde 2, then `input-skor` → a 5th judge-1
 * score). A pristine DB can never match it.
 *
 * By default this suite copies the app DB to a PRIVATE snapshot (SQLite
 * `VACUUM INTO`, under scripts/verify/.artifacts/tmp/), points the imported
 * domain modules at it via `DB_PATH`, and replays the two documented mutations
 * through the adapter (`setTandingRound`/`setScoringRound` and
 * `addTandingScore`/`addTandingPenilaian`) before comparing. The real app DB is
 * never touched. Use `--no-replay-mutations` to skip replay and the snapshot;
 * `--db <path>` chooses the source DB.
 *
 * Fixtures that are raw Lucid model dumps (`kategori-seni-list`) are normalised
 * FIXTURE-side by `normaliseLucidDump()`: `$attributes` is hoisted and
 * `$relations` merged, `$*`/`__setters__` internals dropped. That dump is a
 * serialisation artefact, not the API contract.
 * =======================================================================
 */

import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { UsageError, intOption, parseArgv } from './lib/cli'
import { compareValues, formatDiffs, normaliseLucidDump, toJsonSafe } from './lib/compare'
import {
  artifactsDir,
  defaultServiceFixturesDir,
  loadServiceErrors,
  loadServiceIndex,
  readJsonFile,
  resolveFromRepo,
  type ServiceErrorFixture,
  type ServiceFixtureEntry,
} from './lib/fixtures'
import {
  AdapterLoadError,
  AdapterNotReadyError,
  loadServiceAdapter,
  type ServiceAdapterHandle,
  type ServicesAdapter,
} from './adapters/services'
import { buildReport, finish, setupError, useColor, type CheckResult } from './lib/report'

interface CallSpec {
  method: keyof ServicesAdapter
  args: (number | string)[]
  /** Legacy fixture names whose capture was a known error (see _errors.json). */
  knownError?: boolean
}

/** Fixtures whose legacy-shaped composer is deferred to a later phase. */
const PENDING: Record<string, { slot: keyof ServicesAdapter; symbol: string; where: string }> = {
  'pertandingan-list': {
    slot: 'listPertandingan',
    symbol: 'getPertandinganList',
    where: 'src/domain/jadwal-tanding.ts (P3)',
  },
}

const CALLS: Record<string, CallSpec> = {
  'tournament-list': { method: 'listTournaments', args: [] },
  'kategori-list': { method: 'listKategori', args: [] },
  'kategori-seni-list': { method: 'listKategoriSeni', args: [] },
  'kelas-list': { method: 'listKelas', args: [] },
  'kontingen-list': { method: 'listKontingen', args: [] },
  'pertandingan-list': { method: 'listPertandingan', args: [] },
  'tanding-pertandingan-data-13': { method: 'getTandingMatchData', args: [13] },
  'seni-pertandingan-data-5': { method: 'getSeniMatchData', args: [5] },
  'rekap-juara-kelas-3': { method: 'getRekapJuara', args: [3] },
  // Recorded in legacy/fixtures/services/_errors.json, not in _index.json.
  'rekap-medali': { method: 'getRekapMedali', args: [], knownError: true },
}

const TANDING_FIXTURE = 'tanding-pertandingan-data-13'
const TANDING_MATCH_ID = 13

function usage(): string {
  return `Usage: bun scripts/verify/service-parity.ts [options]

Options:
  --fixtures-dir <dir>       Service fixtures (default legacy/fixtures/services)
  --adapter <file>           Explicit adapter module (also VERIFY_SERVICES_ADAPTER)
  --tournament-id <id>       Active tournament for legacy-style exports (default 5)
  --fixtures <a,b,c>         Only these fixture names
  --db <path>                App DB to snapshot for replay (default DB_PATH env or data/digisilat.sqlite)
  --replay-mutations         Replay kontrol-ronde/input-skor (default)
  --no-replay-mutations      Disable replay and the DB snapshot
  --json                     Machine-readable report on stdout
  --diff                     Include the first structural differences
  --verbose                  Print passing fixtures too`
}

function containsLucidInternals(value: unknown): boolean {
  if (Array.isArray(value)) return value.some((entry) => containsLucidInternals(entry))
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (Object.prototype.hasOwnProperty.call(record, '$attributes')) return true
  return Object.values(record).some((entry) => containsLucidInternals(entry))
}

/** Consistent snapshot of the app DB (safe with WAL); used for mutation replay. */
function snapshotDatabase(source: string, destination: string): void {
  const db = new Database(source, { readonly: true })
  try {
    db.run('VACUUM INTO ?', [destination])
  } finally {
    db.close()
  }
}

interface ReplayOutcome {
  note: string
  applied: string[]
  missing: string[]
}

/**
 * Reconstruct the post-socket state of match 13 on the private DB snapshot:
 *   kontrol-ronde {pertandinganId:13, ronde:2}  (legacy sets data.ronde = 2)
 *   input-skor    {pertandinganId:13, nomorJuri:1, nilai:{sudut:'merah',nilai:1,ronde:1}}
 * Idempotent-ish: only mutates what is still pristine (ronde != 2 / 4 judge-1 scores).
 */
async function ensurePostSocketState(handle: ServiceAdapterHandle): Promise<ReplayOutcome> {
  const adapter = handle.adapter
  let payload: Record<string, unknown> | null
  try {
    const raw = await adapter.getTandingMatchData(TANDING_MATCH_ID)
    payload = toJsonSafe(raw) as Record<string, unknown> | null
  } catch (error) {
    return {
      note: `post-socket replay skipped: getTandingMatchData(13) threw: ${(error as Error).message}`,
      applied: [],
      missing: [],
    }
  }
  if (payload === null || typeof payload !== 'object') {
    return {
      note: 'post-socket replay skipped: getTandingMatchData(13) returned null',
      applied: [],
      missing: [],
    }
  }

  const round = Number(payload.ronde)
  const dewan = payload.dewanJuri as Record<string, { penilaian?: unknown[] }> | undefined
  const judgeOneEntries = Array.isArray(dewan?.['1']?.penilaian) ? dewan['1']!.penilaian!.length : 0
  const applied: string[] = []
  const missing: string[] = []

  if (round !== 2) {
    if (typeof adapter.setTandingRound !== 'function') {
      missing.push('setTandingRound(matchId, ronde) (alias: setScoringRound(id, ronde))')
    } else {
      await adapter.setTandingRound(TANDING_MATCH_ID, 2)
      applied.push('kontrol-ronde → ronde 2')
    }
  }

  if (judgeOneEntries === 4) {
    if (typeof adapter.addTandingScore !== 'function') {
      missing.push('addTandingScore(matchId, score) (alias: addTandingPenilaian(input))')
    } else {
      await adapter.addTandingScore(TANDING_MATCH_ID, {
        sudut: 'merah',
        nilai: 1,
        ronde: 1,
        nomorJuri: 1,
      })
      applied.push('input-skor juri 1 merah +1')
    }
  }

  if (missing.length > 0) {
    return {
      note: `post-socket replay NOT-READY; missing adapter hook(s): ${missing.join(', ')}`,
      applied,
      missing,
    }
  }
  if (applied.length === 0) {
    return {
      note: `post-socket state already present (ronde ${round}, ${judgeOneEntries} judge-1 scores); no replay needed`,
      applied,
      missing,
    }
  }
  return {
    note: `replayed post-socket state on private DB snapshot: ${applied.join(' + ')}`,
    applied,
    missing,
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
  // `--no-replay-mutations` is parsed by lib/cli.ts as replay-mutations=false.
  const replayMutations = cli.flags.get('replay-mutations') !== false

  let fixturesDir: string
  let tournamentId: number
  let selected: string[]
  try {
    fixturesDir = resolveFromRepo(cli.get('fixtures-dir') ?? defaultServiceFixturesDir())
    tournamentId = intOption(cli, 'tournament-id', 5, 1, 1_000_000)
    selected = cli.getList('fixtures')
  } catch (error) {
    if (error instanceof UsageError) setupError('service-parity', 'in-process', error.message, { json })
    throw error
  }

  let index: ServiceFixtureEntry[]
  let errors: ServiceErrorFixture[]
  try {
    index = await loadServiceIndex(fixturesDir)
    errors = await loadServiceErrors(fixturesDir)
  } catch (error) {
    setupError('service-parity', fixturesDir, (error as Error).message, { json })
  }

  if (selected.length > 0) {
    const known = new Set([...index.map((entry) => entry.name), ...errors.map((entry) => entry.name)])
    const unknown = selected.filter((name) => !known.has(name))
    if (unknown.length > 0) {
      setupError(
        'service-parity',
        fixturesDir,
        `unknown fixture(s): ${unknown.join(', ')}. Known: ${[...known].sort().join(', ')}`,
        { json },
      )
    }
  }

  const notes: string[] = []
  let tempDbPath: string | null = null

  // Point the app's domain layer at a private DB snapshot before importing any
  // module from src/ (config.ts reads DB_PATH at import time).
  if (replayMutations) {
    const sourceDb = resolveFromRepo(
      cli.get('db') ?? process.env.DB_PATH ?? 'data/digisilat.sqlite',
    )
    if (!existsSync(sourceDb)) {
      setupError('service-parity', fixturesDir, `app database not found for replay: ${sourceDb}`, {
        json,
        notes: ['run `bun run db:seed` first, or pass --db <path>, or use --no-replay-mutations'],
      })
    }
    const tempDir = join(artifactsDir(), 'tmp')
    mkdirSync(tempDir, { recursive: true })
    // Remove snapshots left behind by earlier runs (own prefix only).
    for (const entry of readdirSync(tempDir)) {
      if (entry.startsWith('service-parity-')) rmSync(join(tempDir, entry), { force: true })
    }
    tempDbPath = join(tempDir, `service-parity-${process.pid}.sqlite`)
    try {
      snapshotDatabase(sourceDb, tempDbPath)
    } catch (error) {
      setupError('service-parity', fixturesDir, `cannot snapshot ${sourceDb}: ${(error as Error).message}`, {
        json,
      })
    }
    process.once('exit', () => {
      try {
        if (!tempDbPath) return
        // Drizzle opens the snapshot in WAL mode: clean up sidecars too.
        for (const suffix of ['', '-wal', '-shm']) rmSync(`${tempDbPath}${suffix}`, { force: true })
      } catch {
        // best effort
      }
    })
    process.env.DB_PATH = tempDbPath
    notes.push(`private DB snapshot: ${tempDbPath} (source ${sourceDb})`)
  } else {
    notes.push('mutation replay disabled (--no-replay-mutations); tanding-13 expects a post-socket DB')
  }

  let handle: ServiceAdapterHandle
  try {
    handle = await loadServiceAdapter({
      adapterPath: cli.get('adapter'),
      tournamentId,
      allowMissing: ['listPertandingan'],
    })
  } catch (error) {
    if (error instanceof AdapterNotReadyError) {
      if (json) {
        const report = buildReport({
          suite: 'service-parity',
          target: fixturesDir,
          startedAt,
          checks: [
            {
              name: 'adapter',
              status: 'fail',
              detail: `adapter not ready: ${error.missing.join(', ')}`,
            },
          ],
          notes: error.explanation().split('\n'),
          setupError: true,
        })
        finish(report, { json: true, diff: false, color })
      }
      process.stdout.write(`\nservice-parity: ${error.explanation()}\n`)
      process.exit(2)
    }
    if (error instanceof AdapterLoadError) {
      setupError('service-parity', fixturesDir, error.message, { json })
    }
    setupError('service-parity', fixturesDir, (error as Error).message, { json })
  }

  notes.push(
    `adapter: ${handle.source} (source resolved: ${Object.entries(handle.resolved)
      .map(([slot, exported]) => `${slot}→${exported}`)
      .join(', ')})`,
    `active tournament id: ${handle.tournamentId}`,
  )
  for (const slot of handle.unavailable) {
    notes.push(`adapter slot unavailable (allowed): ${slot}`)
  }

  // Replay the two mutating socket scenarios on the private snapshot.
  let replayNotReady: string[] = []
  if (replayMutations) {
    const outcome = await ensurePostSocketState(handle)
    notes.push(outcome.note)
    replayNotReady = outcome.missing
  }

  const checks: CheckResult[] = []
  let notReady = false
  const entries = index.filter((entry) => selected.length === 0 || selected.includes(entry.name))
  const lucidNormalised: string[] = []

  for (const entry of entries) {
    const spec = CALLS[entry.name]
    if (!spec) {
      checks.push({
        name: entry.name,
        status: 'fail',
        detail: 'no adapter mapping for fixture (add it to CALLS in service-parity.ts)',
      })
      continue
    }

    const pending = PENDING[entry.name]
    if (pending && handle.unavailable.includes(pending.slot)) {
      checks.push({
        name: entry.name,
        status: 'skip',
        detail: `not ready: adapter must export ${pending.symbol}() from ${pending.where}`,
      })
      notReady = true
      continue
    }

    if (entry.name === TANDING_FIXTURE && replayMutations && replayNotReady.length > 0) {
      checks.push({
        name: entry.name,
        status: 'skip',
        detail: `not ready: post-socket replay hooks missing — ${replayNotReady.join(', ')}`,
      })
      notReady = true
      continue
    }

    const rawExpected = await readJsonFile<unknown>(`${fixturesDir}/${entry.name}.json`)
    if (containsLucidInternals(rawExpected)) lucidNormalised.push(entry.name)
    const expected = normaliseLucidDump(rawExpected)
    const method = handle.adapter[spec.method]
    if (typeof method !== 'function') {
      checks.push({
        name: entry.name,
        status: 'skip',
        detail: `adapter does not expose ${spec.method} (optional)`,
      })
      continue
    }

    try {
      const call = method as (...args: unknown[]) => Promise<unknown>
      const raw = await call(...spec.args)
      const actual = toJsonSafe(raw)
      const diffs = compareValues(expected, actual)
      if (diffs.length === 0) {
        checks.push({ name: entry.name, status: 'pass', detail: `${spec.method}() deep-equal` })
      } else {
        checks.push({
          name: entry.name,
          status: 'fail',
          detail: `${diffs.length} structural difference(s) in ${spec.method}()`,
          diff: formatDiffs(diffs),
        })
      }
    } catch (error) {
      checks.push({
        name: entry.name,
        status: 'fail',
        detail: `${spec.method}() threw: ${(error as Error).message}`,
      })
    }
  }

  if (lucidNormalised.length > 0) {
    notes.push(
      `fixture-side Lucid normalisation applied to: ${lucidNormalised.join(', ')} ` +
        '(hoisted $attributes, merged $relations, dropped $*/__setters__)',
    )
  }

  // Known-error fixtures (from _errors.json): informational, never failing.
  const knownErrors = errors.filter((entry) => selected.length === 0 || selected.includes(entry.name))
  for (const entry of knownErrors) {
    const spec = CALLS[entry.name]
    const method = spec ? handle.adapter[spec.method] : undefined
    if (typeof method !== 'function') {
      checks.push({
        name: entry.name,
        status: 'skip',
        detail: `known legacy error (${entry.error}); adapter exposes no probe for it`,
      })
      continue
    }
    try {
      const call = method as (...args: unknown[]) => Promise<unknown>
      const raw = await call(...(spec?.args ?? []))
      checks.push({
        name: entry.name,
        status: 'skip',
        detail: `legacy threw "${entry.error}"; new app returned a value (documented fix allowed, not a parity failure)`,
        stats: { returnedType: typeof raw },
      })
    } catch (error) {
      checks.push({
        name: entry.name,
        status: 'pass',
        detail: `legacy threw "${entry.error}"; new app threw "${(error as Error).message}" (known error preserved)`,
      })
    }
  }

  const report = buildReport({
    suite: 'service-parity',
    target: handle.source,
    startedAt,
    checks,
    notes,
    notReady,
  })
  finish(report, { json, diff, verbose, color })
}

main().catch((error) => {
  process.stderr.write(`service-parity: unexpected error\n${(error as Error).stack ?? error}\n`)
  process.exit(2)
})
