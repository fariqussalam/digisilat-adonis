#!/usr/bin/env bun
/**
 * Service-level parity: re-run the 9 legacy service fixtures against the NEW
 * app's domain functions (via `adapters/services.ts`) and deep-compare JSON.
 *
 *   bun scripts/verify/service-parity.ts
 *   bun scripts/verify/service-parity.ts --adapter src/domain/repos.ts --diff
 *   bun scripts/verify/service-parity.ts --tournament-id 5 --fixtures tanding-pertandingan-data-13
 *
 * Exit codes: 0 all match · 1 mismatch · 2 adapter not ready / setup error.
 * "Adapter not ready" is the expected result until the data agent lands the
 * repo/payload layer; it is reported clearly and never crashes.
 */

import { UsageError, intOption, parseArgv } from './lib/cli'
import { compareValues, formatDiffs, toJsonSafe } from './lib/compare'
import {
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
  // Recorded in fixtures/legacy/services/_errors.json, not in _index.json.
  'rekap-medali': { method: 'getRekapMedali', args: [], knownError: true },
}

function usage(): string {
  return `Usage: bun scripts/verify/service-parity.ts [options]

Options:
  --fixtures-dir <dir>   Service fixtures (default fixtures/legacy/services)
  --adapter <file>       Explicit adapter module (also VERIFY_SERVICES_ADAPTER)
  --tournament-id <id>   Active tournament for legacy-style exports (default 5)
  --fixtures <a,b,c>     Only these fixture names
  --json                 Machine-readable report on stdout
  --diff                 Include the first structural differences
  --verbose              Print passing fixtures too`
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

  let handle: ServiceAdapterHandle
  try {
    handle = await loadServiceAdapter({
      adapterPath: cli.get('adapter'),
      tournamentId,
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

  const notes: string[] = [
    `adapter: ${handle.source} (source resolved: ${Object.entries(handle.resolved)
      .map(([slot, exported]) => `${slot}→${exported}`)
      .join(', ')})`,
    `active tournament id: ${handle.tournamentId}`,
  ]

  const checks: CheckResult[] = []
  const entries = index.filter((entry) => selected.length === 0 || selected.includes(entry.name))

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

    const expected = await readJsonFile<unknown>(`${fixturesDir}/${entry.name}.json`)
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

  // Known-error fixtures (from _errors.json): informational, never failing.
  const knownErrors = errors.filter(
    (entry) => selected.length === 0 || selected.includes(entry.name),
  )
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
  })
  finish(report, { json, diff, verbose, color })
}

main().catch((error) => {
  process.stderr.write(`service-parity: unexpected error\n${(error as Error).stack ?? error}\n`)
  process.exit(2)
})
