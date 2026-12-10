#!/usr/bin/env bun
/**
 * Performance + query-count measurement for the hot GET routes (P6a).
 *
 * Two independent measurements, printed as one table:
 *
 *  1. **Latency** — `--base-url <url>` fires `--requests` sequential requests
 *     per route (after `--warmup`) and reports p50/p95 in milliseconds.
 *  2. **SQL statements per request** — the script imports `src/app.ts` in THIS
 *     process with `PERF_SQL_COUNT=1` (see `src/db/client.ts`) and replays each
 *     route through the Elysia pipeline, counting every `bun:sqlite` statement
 *     execution. The counter is only installed when the env flag is set, so the
 *     app itself never pays for it.
 *
 * Budgets are deliberately generous (they guard against regressions of the
 * order of magnitude an N+1 reintroduction would cause, not against micro
 * jitter). A route fails when `p95 > 250 ms` or `statements > budget`.
 *
 * Usage:
 *
 *   bun scripts/verify/perf.ts --base-url http://127.0.0.1:3000
 *   bun scripts/verify/perf.ts --base-url http://127.0.0.1:3000 --json
 *   bun scripts/verify/perf.ts --no-latency --db data/digisilat.sqlite
 *   bun scripts/verify/perf.ts --requests 100 --routes jadwal-tanding,rekap-juara
 *
 * Exit codes: 0 budgets met, 1 regression, 2 setup problem (no target / no DB).
 *
 * NOTE: the in-process replay opens the SQLite file named by `--db` (default
 * `DB_PATH` or `data/digisilat.sqlite`) **read/write through the app's normal
 * client**. It only issues GETs that do not mutate, so running it against a live
 * server's DB is safe; the statement counts are then directly comparable with
 * that server as long as it serves the same file.
 */
import { existsSync } from 'node:fs'
import { Database } from 'bun:sqlite'
import { EXIT, UsageError, intOption, parseArgv } from './lib/cli'
import { buildReport, finish, makeColors, setupError, useColor, type CheckResult } from './lib/report'

interface RouteSpec {
  /** Stable name used by `--routes` and the JSON report. */
  slug: string
  path: string
  /** Statements/request budget (generous; see docs/PERFORMANCE.md). */
  budget: number
  /** Status codes that are expected (mutual parity failures return 500). */
  allowStatus?: number[]
}

/**
 * The hot GET routes. `budget` is the statements/request ceiling documented in
 * `docs/PERFORMANCE.md` — it is ~2x the measured value so a reintroduced N+1
 * (≈10 extra statements per match row) trips it immediately.
 */
export const PERF_ROUTES: readonly RouteSpec[] = [
  // Budgets ≈ measured value on the seeded DB + 50–70 % headroom. Reintroducing
  // the per-row lookups (≈10–12 statements per match row) trips them instantly.
  { slug: 'jadwal-tanding', path: '/pertandingan/jadwal/tanding', budget: 14 },
  { slug: 'jadwal-seni', path: '/pertandingan/jadwal/seni', budget: 12 },
  { slug: 'rekap-juara', path: '/pertandingan/rekap-juara', budget: 40 },
  // The seeded DB intentionally triggers the legacy cross-tournament kontingen
  // 500 (parity contract); the route is measured as an error path there. A DB
  // without that defect renders the page (200), also accepted.
  { slug: 'rekap-medali', path: '/pertandingan/rekap-medali', budget: 30, allowStatus: [200, 500] },
  { slug: 'tanding-gelanggang-1', path: '/tanding/gelanggang/1', budget: 16 },
  { slug: 'tanding-gelanggang-1-dewan', path: '/tanding/gelanggang/1/dewan', budget: 16 },
  { slug: 'seni-pool-1', path: '/seni/pool/1', budget: 10 },
  { slug: 'undian-tanding', path: '/undian/tanding', budget: 6 },
  { slug: 'undian-seni', path: '/undian/seni', budget: 6 },
  { slug: 'bracket-info-kelas-3', path: '/pertandingan/bracket-info?kelas=3', budget: 24 },
  { slug: 'kategori', path: '/kategori', budget: 6 },
  { slug: 'peserta-tanding', path: '/peserta/tanding', budget: 12 },
] as const

const LATENCY_BUDGET_MS = 250

interface RouteMeasurement {
  slug: string
  path: string
  budget: number
  status: number | null
  p50: number | null
  p95: number | null
  statements: number | null
  requests: number
  failures: string[]
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN
  // Nearest-rank (the harness only needs a stable, easily explained number).
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]!
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

async function measureLatency(
  baseUrl: string,
  route: RouteSpec,
  requests: number,
  warmup: number,
): Promise<{ status: number; p50: number; p95: number; count: number }> {
  let status = 0
  for (let i = 0; i < warmup; i++) {
    const response = await fetch(`${baseUrl}${route.path}`, { redirect: 'manual' })
    await response.arrayBuffer()
    status = response.status
  }
  const samples: number[] = []
  for (let i = 0; i < requests; i++) {
    const started = performance.now()
    const response = await fetch(`${baseUrl}${route.path}`, { redirect: 'manual' })
    await response.arrayBuffer()
    samples.push(performance.now() - started)
    status = response.status
  }
  samples.sort((a, b) => a - b)
  return {
    status,
    p50: percentile(samples, 50),
    p95: percentile(samples, 95),
    count: samples.length,
  }
}

/**
 * Install `PERF_SQL_COUNT=1` + the DB path *before* the app modules load, then
 * replay one route through the real Elysia pipeline and count statements.
 */
async function loadInProcessHarness(dbPath: string): Promise<{
  replay: (path: string) => Promise<{ status: number; statements: number }>
  close: () => void
}> {
  process.env.DB_PATH = dbPath
  process.env.PERF_SQL_COUNT = '1'

  const [appModule, clientModule] = await Promise.all([
    import(new URL('../../src/app.ts', import.meta.url).href),
    import(new URL('../../src/db/client.ts', import.meta.url).href),
  ])
  const { app, loadHandlers } = appModule as typeof import('../../src/app')
  const { openDb, sqlStatementCount, resetSqlStatementCount, closeDb } = clientModule as typeof import('../../src/db/client')

  // The active-tournament middleware opens its own read-only `bun:sqlite`
  // connection (`src/http/tournament.ts`); count its `query()` round-trips too
  // so the number is the real per-request total.
  let middlewareStatements = 0
  const proto = Database.prototype as unknown as { query: (...args: unknown[]) => unknown }
  const originalQuery = proto.query
  proto.query = function patchedQuery(this: unknown, ...args: unknown[]) {
    middlewareStatements++
    return originalQuery.apply(this, args)
  }

  await loadHandlers()
  openDb()

  const url = (path: string) => new URL(path, 'http://perf.local').href

  // Warm up module/template caches once so the first measured route is fair.
  for (const path of ['/', '/kategori']) {
    const response = await app.handle(new Request(url(path)))
    await response.text()
  }

  return {
    replay: async (path: string) => {
      resetSqlStatementCount()
      middlewareStatements = 0
      const response = await app.handle(new Request(url(path), { redirect: 'manual' }))
      const body = await response.text()
      const statements = sqlStatementCount() + middlewareStatements
      if (response.status >= 500) {
        // Keep the replay honest: a 500 still consumes statements, but its body
        // is a fixed error page (no partial render leaks into the measurement).
        void body
      }
      return { status: response.status, statements }
    },
    close: () => {
      proto.query = originalQuery as typeof proto.query
      closeDb()
    },
  }
}

function formatTable(rows: readonly RouteMeasurement[], colors: ReturnType<typeof makeColors>): string {
  const header = [
    pad('route', 26),
    pad('status', 6),
    pad('p50 ms', 8),
    pad('p95 ms', 8),
    pad('stmt/req', 9),
    pad('budget', 7),
    'result',
  ].join(' ')
  const lines = [colors.bold(header)]
  for (const row of rows) {
    lines.push(
      [
        pad(row.slug, 26),
        pad(row.status === null ? 'n/a' : String(row.status), 6),
        pad(row.p50 === null ? 'n/a' : row.p50.toFixed(2), 8),
        pad(row.p95 === null ? 'n/a' : row.p95.toFixed(2), 8),
        pad(row.statements === null ? 'n/a' : String(row.statements), 9),
        pad(String(row.budget), 7),
        row.failures.length === 0
          ? colors.green('PASS')
          : `${colors.red('FAIL')} ${colors.dim(row.failures.join('; '))}`,
      ].join(' '),
    )
  }
  return lines.join('\n')
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + ' '.repeat(width - value.length)
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  let cli
  try {
    cli = parseArgv(argv)
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`${error.message}\n`)
      return EXIT.setup
    }
    throw error
  }

  const json = cli.has('json')
  const color = useColor()
  const colors = makeColors(!json && color)
  // `--json` must be the only thing on stdout. The in-process app logs through
  // `console.log` (handler discovery) and shares its warn/error stream with this
  // script, so route console.log to stderr before importing it.
  if (json) {
    console.log = (...args: unknown[]) => {
      process.stderr.write(`${args.map((arg) => String(arg)).join(' ')}\n`)
    }
  }

  let requests: number
  let warmup: number
  try {
    requests = intOption(cli, 'requests', 50, 5, 10_000)
    warmup = intOption(cli, 'warmup', 5, 0, 1_000)
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`${error.message}\n`)
      return EXIT.setup
    }
    throw error
  }

  const baseUrl = cli.get('base-url') ?? process.env.BASE_URL
  const dbPath = cli.get('db') ?? process.env.DB_PATH ?? 'data/digisilat.sqlite'
  // `parseArgv` maps `--no-x` to `x = false`; read the value, not the raw flag.
  const latencyEnabled = cli.flags.get('latency') !== false && Boolean(baseUrl)
  const countEnabled = cli.flags.get('count') !== false

  if (!latencyEnabled && !countEnabled) {
    process.stderr.write('nothing to measure: pass --base-url and/or drop --no-count\n')
    return EXIT.setup
  }
  if (latencyEnabled && baseUrl) {
    try {
      const ping = await fetch(`${baseUrl}/`, { redirect: 'manual' })
      await ping.arrayBuffer()
    } catch (error) {
      process.stderr.write(`cannot reach --base-url ${baseUrl}: ${(error as Error).message}\n`)
      return EXIT.setup
    }
  }
  if (countEnabled && !existsSync(dbPath)) {
    process.stderr.write(
      `database not found: ${dbPath} (run \`bun run db:seed --force\` or pass --db)\n`,
    )
    return EXIT.setup
  }

  const selected = new Set(cli.getList('routes'))
  const routes = PERF_ROUTES.filter((route) => selected.size === 0 || selected.has(route.slug))
  if (routes.length === 0) {
    process.stderr.write(`no perf route matched --routes ${[...selected].join(',')}\n`)
    return EXIT.setup
  }

  const startedAt = new Date().toISOString()
  const notes: string[] = [
    `latency: ${latencyEnabled ? `${requests} requests/route (warmup ${warmup}) against ${baseUrl}` : 'disabled'}`,
    `statements/request: in-process Elysia replay with PERF_SQL_COUNT=1 against ${dbPath}`,
    `budgets: p95 <= ${LATENCY_BUDGET_MS} ms, statements/request <= route budget`,
  ]

  // In-process statement counting first (it is the deterministic metric).
  let harness: Awaited<ReturnType<typeof loadInProcessHarness>> | null = null
  if (countEnabled) {
    try {
      harness = await loadInProcessHarness(dbPath)
    } catch (error) {
      const message = (error as Error).message
      if (json) {
        setupError('perf', baseUrl ?? dbPath, `in-process harness failed: ${message}`, { json })
      }
      process.stderr.write(`in-process harness failed: ${message}\n`)
      return EXIT.setup
    }
  }

  const measurements: RouteMeasurement[] = []
  try {
    for (const route of routes) {
      const measurement: RouteMeasurement = {
        slug: route.slug,
        path: route.path,
        budget: route.budget,
        status: null,
        p50: null,
        p95: null,
        statements: null,
        requests: latencyEnabled ? requests : 0,
        failures: [],
      }

      if (harness) {
        const { status, statements } = await harness.replay(route.path)
        measurement.statements = statements
        measurement.status = status
        // A route whose status is unexpected is a parity regression, not a perf
        // one, but it makes the measurement meaningless — report it.
        const allowed = route.allowStatus ?? [200]
        if (!allowed.includes(status)) {
          measurement.failures.push(`unexpected status ${status}`)
        }
        if (statements > route.budget) {
          measurement.failures.push(`statements ${statements} > ${route.budget}`)
        }
      }

      if (latencyEnabled && baseUrl) {
        const latency = await measureLatency(baseUrl, route, requests, warmup)
        measurement.p50 = latency.p50
        measurement.p95 = latency.p95
        measurement.status = latency.status
        if (latency.p95 > LATENCY_BUDGET_MS) {
          measurement.failures.push(`p95 ${latency.p95.toFixed(1)} ms > ${LATENCY_BUDGET_MS}`)
        }
      }

      measurements.push(measurement)
    }
  } finally {
    harness?.close()
  }

  const checks: CheckResult[] = measurements.map((measurement) => ({
    name: measurement.slug,
    path: measurement.path,
    status: measurement.failures.length === 0 ? 'pass' : 'fail',
    detail:
      measurement.failures.length === 0
        ? `p50 ${measurement.p50 === null ? 'n/a' : measurement.p50.toFixed(2)} ms, ` +
          `p95 ${measurement.p95 === null ? 'n/a' : measurement.p95.toFixed(2)} ms, ` +
          `${measurement.statements ?? 'n/a'} statements/request`
        : measurement.failures.join('; '),
    stats: {
      status: measurement.status,
      p50Ms: measurement.p50 === null ? null : round(measurement.p50),
      p95Ms: measurement.p95 === null ? null : round(measurement.p95),
      statements: measurement.statements,
      budget: measurement.budget,
      requests: measurement.requests,
    },
  }))

  const report = buildReport({
    suite: 'perf',
    target: baseUrl ? `${baseUrl} (db ${dbPath})` : `db ${dbPath}`,
    startedAt,
    checks,
    notes,
  })

  if (json) {
    finish(report, { json: true, diff: false })
  }

  process.stdout.write(`${formatTable(measurements, colors)}\n\n`)
  if (report.summary.failed > 0) {
    process.stdout.write(
      colors.red(`${report.summary.failed}/${measurements.length} route(s) over budget`) + '\n',
    )
  } else {
    process.stdout.write(colors.green(`all ${measurements.length} routes within budget`) + '\n')
  }
  for (const note of notes) process.stdout.write(`${colors.cyan('note')} ${note}\n`)
  return report.exitCode
}

const exitCode = await main()
process.exit(exitCode)
