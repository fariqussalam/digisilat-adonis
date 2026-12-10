#!/usr/bin/env bun
/**
 * HTTP parity: request every captured route from a base URL and compare the
 * response to the golden fixture (status + normalised body + recorded headers).
 *
 * Works against the legacy oracle (self-test: must be 100% green) and against
 * the new Bun app (the actual gate).
 *
 *   bun scripts/verify/http-parity.ts --base-url http://127.0.0.1:13333
 *   bun scripts/verify/http-parity.ts --base-url http://127.0.0.1:3000 --diff
 *   bun scripts/verify/http-parity.ts --base-url ... --routes index,kategori-index --json
 *
 * Full-sweep mode (P6 acceptance gate) fetches EVERY read-only GET route in
 * `src/routes/manifest.ts` from both `--base-url` and `--legacy-url`:
 *
 *   bun scripts/verify/http-parity.ts --all \
 *     --base-url http://127.0.0.1:3000 --legacy-url http://127.0.0.1:13333
 *
 * Routes whose legacy response is not 200 are compared status-only (Adonis
 * debug pages are not a UI contract). GET-side-effect routes and the removed
 * `/file/download` are reported as documented SKIPs (see lib/sweep.ts).
 *
 * Exit codes: 0 all match · 1 mismatch · 2 setup error (missing fixtures,
 * unknown route, unreachable target).
 *
 * Normalisation: the four Shield CSRF token markup forms are masked exactly as
 * `scripts/legacy-harness/capture-routes.js` did.  Additional masks are only
 * allowed through `--normalisations <file>` (documented in lib/normalise.ts).
 */

import { join } from 'node:path'
import { UsageError, EXIT, intOption, parseArgv } from './lib/cli'
import { compareValues, formatDiffs } from './lib/compare'
import {
  ACCEPTED_DEVIATIONS,
  STATUS_DEVIATIONS,
  buildSweepPlan,
  deriveSweepIds,
  type ManifestRouteLike,
  type SweepSeedIds,
  type SweepTarget,
} from './lib/sweep'
import { loadRouteManifest } from './adapters/routes'
import { loadCleanupContract } from './adapters/services'
import {
  defaultDbDir,
  loadHttpFixtures,
  loadHttpIndex,
  defaultHttpFixturesDir,
  resolveFromRepo,
  readJsonFile,
  type HttpFixtureEntry,
  type HttpResponseFixture,
} from './lib/fixtures'
import {
  HEADER_ALLOWLIST,
  Normaliser,
  firstLineDiff,
  headerValue,
  validateNormalisationConfig,
  type NormalisationConfig,
} from './lib/normalise'
import {
  buildReport,
  setupError,
  finish,
  useColor,
  type CheckResult,
} from './lib/report'

interface RouteResult {
  fixture: HttpResponseFixture
  check: CheckResult
  networkError: boolean
}

function usage(): string {
  return `Usage: bun scripts/verify/http-parity.ts --base-url <url> [options]

Options:
  --base-url <url>        Target app (also BASE_URL env)
  --fixtures-dir <dir>    HTTP fixtures (default fixtures/legacy/http)
  --routes <a,b,c>        Fixture mode: fixture slugs or exact paths
                          --all mode: manifest path filters (exact or trailing *)
  --all                   Sweep every read-only GET route from src/routes/manifest.ts
  --legacy-url <url>      Reference server for --all (also LEGACY_URL)
  --include-mutating      --all only: include GET-side-effect routes (destructive!)
  --normalisations <file> Extra mask rules (JSON; see lib/normalise.ts)
  --timeout <ms>          Per-request timeout (default 15000)
  --concurrency <n>       Parallel requests (default 4)
  --json                  Machine-readable report on stdout
  --diff                  Show first body difference with context
  --verbose               Print passing routes too`
}

const REQUEST_HEADERS = {
  accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'accept-encoding': 'identity',
  'user-agent': 'DigiSilatLegacyHarness/1.0',
} as const

interface SweepResult {
  checks: CheckResult[]
  notes: string[]
  legacyNetworkErrors: number
  candidateNetworkErrors: number
  total: number
}

function compareHeaderProblems(legacy: Headers, candidate: Headers): string[] {
  const problems: string[] = []
  for (const name of HEADER_ALLOWLIST) {
    const expected = legacy.get(name)
    if (expected === null) continue
    const actual = candidate.get(name)
    if (actual !== expected) {
      problems.push(
        `header ${name}: ${JSON.stringify(actual)} != legacy ${JSON.stringify(expected)}`,
      )
    }
  }
  return problems
}

async function sweepOne(
  target: SweepTarget,
  options: {
    baseUrl: string
    legacyUrl: string
    timeoutMs: number
    normaliser: Normaliser
    diff: boolean
  },
): Promise<{
  check: CheckResult
  legacyNetworkError: boolean
  candidateNetworkError: boolean
  statusOnly: boolean
  nonHtml: boolean
  acceptedDeviations: string[]
}> {
  const { baseUrl, legacyUrl, timeoutMs, normaliser, diff } = options
  const fetchRoute = async (url: string): Promise<Response> =>
    fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: REQUEST_HEADERS,
    })

  const name = `GET ${target.url}`
  let legacy: Response
  try {
    legacy = await fetchRoute(`${legacyUrl}${target.url}`)
  } catch (error) {
    return {
      check: {
        name,
        path: target.url,
        status: 'fail',
        detail: `legacy request failed: ${(error as Error).message}`,
      },
      legacyNetworkError: true,
      candidateNetworkError: false,
      statusOnly: false,
      nonHtml: false,
      acceptedDeviations: [],
    }
  }

  let candidate: Response
  try {
    candidate = await fetchRoute(`${baseUrl}${target.url}`)
  } catch (error) {
    return {
      check: {
        name,
        path: target.url,
        status: 'fail',
        detail: `candidate request failed: ${(error as Error).message}`,
      },
      legacyNetworkError: false,
      candidateNetworkError: true,
      statusOnly: legacy.status !== 200,
      nonHtml: false,
      acceptedDeviations: [],
    }
  }

  // Known legacy 500s (or any non-200): status-only comparison.
  if (legacy.status !== 200) {
    const deviation = STATUS_DEVIATIONS[target.manifestPath]
    if (
      deviation &&
      legacy.status === deviation.legacyStatus &&
      candidate.status === deviation.candidateStatus
    ) {
      return {
        check: {
          name,
          path: target.url,
          status: 'pass',
          detail: `legacy HTTP ${legacy.status} vs candidate HTTP ${candidate.status} — ${deviation.reason}`,
        },
        legacyNetworkError: false,
        candidateNetworkError: false,
        statusOnly: true,
        nonHtml: false,
        acceptedDeviations: [],
      }
    }
    const ok = candidate.status === legacy.status
    return {
      check: {
        name,
        path: target.url,
        status: ok ? 'pass' : 'fail',
        detail: ok
          ? `legacy HTTP ${legacy.status} → status-only match`
          : `legacy HTTP ${legacy.status} vs candidate HTTP ${candidate.status} (status-only)`,
      },
      legacyNetworkError: false,
      candidateNetworkError: false,
      statusOnly: true,
      nonHtml: false,
      acceptedDeviations: [],
    }
  }

  if (candidate.status !== 200) {
    return {
      check: {
        name,
        path: target.url,
        status: 'fail',
        detail: `candidate HTTP ${candidate.status} != legacy HTTP 200`,
      },
      legacyNetworkError: false,
      candidateNetworkError: false,
      statusOnly: false,
      nonHtml: false,
      acceptedDeviations: [],
    }
  }

  const problems = compareHeaderProblems(legacy.headers, candidate.headers)
  const contentType = (legacy.headers.get('content-type') ?? '').toLowerCase()
  let diffText: string | undefined
  let kind = 'html'
  let nonHtml = false

  const acceptedDeviations: string[] = []
  if (contentType.includes('text/html')) {
    let expected = normaliser.normalise(await legacy.text(), target.manifestPath)
    let actual = normaliser.normalise(await candidate.text(), target.manifestPath)
    for (const deviation of ACCEPTED_DEVIATIONS) {
      const concretePath = target.url.split('?')[0] ?? target.url
      if (!deviation.pathPattern.test(concretePath)) continue
      expected = deviation.mask(expected)
      actual = deviation.mask(actual)
      acceptedDeviations.push(deviation.id)
    }
    if (expected !== actual) {
      problems.push('normalised HTML body differs')
      diffText = firstLineDiff(expected, actual, diff ? 3 : 1)
    }
    kind = 'html'
  } else if (contentType.includes('json')) {
    kind = 'json'
    const expectedText = await legacy.text()
    const actualText = await candidate.text()
    let parsedExpected: unknown
    let parsedActual: unknown
    try {
      parsedExpected = JSON.parse(expectedText)
      parsedActual = JSON.parse(actualText)
    } catch {
      if (expectedText.trim() !== actualText.trim()) {
        problems.push('JSON body differs (unparseable on one side)')
        diffText = firstLineDiff(expectedText, actualText, diff ? 3 : 1)
      }
    }
    if (parsedExpected !== undefined || parsedActual !== undefined) {
      const diffs = compareValues(parsedExpected, parsedActual, { limit: 10 })
      if (diffs.length > 0) {
        problems.push(`${diffs.length} JSON difference(s)`)
        diffText = formatDiffs(diffs, 10)
      }
    }
  } else {
    // Binary/document response (DOCX/XLSX/PDF): bytes are not stable; the
    // contract is status + content type (compared above).
    kind = contentType || 'non-html'
    nonHtml = true
  }

  const ok = problems.length === 0
  const acceptedSuffix =
    acceptedDeviations.length > 0 ? `; accepted-deviation: ${acceptedDeviations.join(', ')}` : ''
  return {
    check: {
      name,
      path: target.url,
      status: ok ? 'pass' : 'fail',
      detail: ok ? `${legacy.status}, ${kind}${acceptedSuffix}` : `${problems.join('; ')}${acceptedSuffix}`,
      diff: diffText,
    },
    legacyNetworkError: false,
    candidateNetworkError: false,
    statusOnly: false,
    nonHtml,
    acceptedDeviations,
  }
}

async function runSweep(options: {
  baseUrl: string
  legacyUrl: string
  timeoutMs: number
  concurrency: number
  includeMutating: boolean
  filters: string[]
  normaliser: Normaliser
  diff: boolean
  json: boolean
}): Promise<SweepResult> {
  let manifest: ManifestRouteLike[]
  try {
    manifest = await loadRouteManifest()
  } catch (error) {
    setupError('http-parity', options.baseUrl, (error as Error).message, { json: options.json })
  }
  let ids: SweepSeedIds
  let cleanupSource = 'none'
  try {
    const seed = await readJsonFile<Record<string, Record<string, unknown>[]>>(
      join(defaultDbDir(), 'seed.json'),
    )
    const cleanup = await loadCleanupContract()
    cleanupSource = cleanup.source
    const dropped = new Set(
      cleanup.contract.dropped.map((row) => `${row.table}#${String(row.id)}`),
    )
    ids = deriveSweepIds(seed, dropped)
  } catch (error) {
    setupError('http-parity --all', options.baseUrl, `cannot derive sweep ids from the seed: ${(error as Error).message}`, {
      json: options.json,
    })
  }
  const plan = buildSweepPlan(manifest, {
    ids,
    includeMutating: options.includeMutating,
    filters: options.filters,
  })
  if (plan.targets.length === 0) {
    setupError(
      'http-parity',
      options.baseUrl,
      options.filters.length > 0
        ? `no manifest GET routes matched --routes ${options.filters.join(',')}`
        : 'route manifest has no GET routes to sweep',
      { json: options.json },
    )
  }

  const checks: CheckResult[] = []
  for (const skip of plan.skipped) {
    checks.push({
      name: `GET ${skip.manifestPath}`,
      path: skip.manifestPath,
      status: 'skip',
      detail: skip.reason,
    })
  }

  const results: {
    check: CheckResult
    legacyNetworkError: boolean
    candidateNetworkError: boolean
    statusOnly: boolean
    nonHtml: boolean
    acceptedDeviations: string[]
  }[] = new Array(plan.targets.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (true) {
      const slot = cursor++
      if (slot >= plan.targets.length) return
      results[slot] = await sweepOne(plan.targets[slot]!, {
        baseUrl: options.baseUrl,
        legacyUrl: options.legacyUrl,
        timeoutMs: options.timeoutMs,
        normaliser: options.normaliser,
        diff: options.diff,
      })
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(options.concurrency, plan.targets.length) }, () => worker()),
  )

  const notes: string[] = []
  let legacyNetworkErrors = 0
  let candidateNetworkErrors = 0
  const statusOnly: string[] = []
  const nonHtml: string[] = []
  const acceptedByRoute = new Map<string, string[]>()
  for (const result of results) {
    checks.push(result.check)
    if (result.legacyNetworkError) legacyNetworkErrors++
    if (result.candidateNetworkError) candidateNetworkErrors++
    if (result.statusOnly) statusOnly.push(result.check.path ?? '')
    if (result.nonHtml) nonHtml.push(result.check.path ?? '')
    if (result.acceptedDeviations.length > 0) {
      acceptedByRoute.set(result.check.name, result.acceptedDeviations)
    }
  }
  notes.push(
    `sweep ids derived from fixtures/legacy/db/seed.json + LEGACY_CLEANUP (${cleanupSource}): ` +
      `tournament=${ids.tournamentId} kelas=${ids.kelasId} kategori_seni=${ids.kategoriSeniId} ` +
      `pesilat=${ids.pesilatId} pesilat_seni=${ids.pesilatSeniId} officials=${ids.officialsId} ` +
      `pertandingan=${ids.pertandinganId} undian=${ids.undianId} ` +
      `nomor_gelanggang=${ids.nomorGelanggang} nomor_pool=${ids.nomorPool}`,
  )
  notes.push(
    `sweep: ${plan.targets.length} GET request(s), ${plan.skipped.length} skipped ` +
      `(read-only; GET-side-effect routes and documented deviations excluded)`,
  )
  if (acceptedByRoute.size > 0) {
    const summary = [...acceptedByRoute.entries()]
      .map(([route, deviations]) => `${route} [${deviations.join(', ')}]`)
      .join(', ')
    notes.push(`accepted-deviations applied (masked, not failures): ${summary}`)
  }
  if (statusOnly.length > 0) {
    notes.push(`status-only comparison (legacy non-200): ${statusOnly.join(', ')}`)
  }
  if (nonHtml.length > 0) {
    notes.push(`non-HTML body skipped (status + content-type only): ${nonHtml.join(', ')}`)
  }
  if (plan.skipped.length > 0) {
    notes.push(`skipped routes: ${plan.skipped.map((skip) => skip.manifestPath).join(', ')}`)
  }
  if (legacyNetworkErrors > 0) {
    notes.push(`${legacyNetworkErrors}/${plan.targets.length} legacy requests failed at the network level`)
  }
  if (candidateNetworkErrors > 0) {
    notes.push(`${candidateNetworkErrors}/${plan.targets.length} candidate requests failed at the network level`)
  }

  return { checks, notes, legacyNetworkErrors, candidateNetworkErrors, total: plan.targets.length }
}

/**
 * Fixture statuses where a documented plan deviation allows an alternative
 * candidate status (kept narrow and documented in the README).
 */
const FIXTURE_STATUS_DEVIATIONS: Record<string, { allowed: number[]; reason: string }> = {
  'rekap-medali-seni': {
    allowed: [501],
    reason:
      'documented deviation REWRITE_PLAN §6.6: legacy 500 (missing view); the rewrite may return 501 until the additive seni recap lands',
  },
}

function notFoundRoute(route: string, index: readonly HttpFixtureEntry[]): boolean {
  return !index.some((entry) => entry.slug === route || entry.path === route)
}

async function main(): Promise<void> {
  const cli = parseArgv(process.argv.slice(2))
  if (cli.has('help')) {
    process.stdout.write(`${usage()}\n`)
    process.exit(EXIT.ok)
  }

  const startedAt = new Date().toISOString()
  const json = cli.has('json')
  const diff = cli.has('diff')
  const verbose = cli.has('verbose')
  const color = useColor()

  let baseUrl: string
  let fixturesDir: string
  let timeoutMs: number
  let concurrency: number
  let selectedRoutes: string[]
  let normalisationConfig: NormalisationConfig | null = null
  let allMode: boolean
  let includeMutating: boolean
  let legacyUrl: string

  try {
    baseUrl = cli.require('base-url', 'BASE_URL').replace(/\/+$/, '')
    fixturesDir = resolveFromRepo(cli.get('fixtures-dir') ?? defaultHttpFixturesDir())
    timeoutMs = intOption(cli, 'timeout', 15_000, 100, 300_000)
    concurrency = intOption(cli, 'concurrency', 4, 1, 32)
    selectedRoutes = cli.getList('routes')
    allMode = cli.has('all')
    includeMutating = cli.has('include-mutating')
    legacyUrl = (cli.get('legacy-url') ?? process.env.LEGACY_URL ?? '').replace(/\/+$/, '')
    if (allMode && legacyUrl.length === 0) {
      throw new UsageError('--all requires --legacy-url <oracle> (or LEGACY_URL) for comparison')
    }
    const normPath = cli.get('normalisations')
    if (normPath) {
      normalisationConfig = validateNormalisationConfig(
        await readJsonFile<unknown>(resolveFromRepo(normPath)),
        normPath,
      )
    }
  } catch (error) {
    if (error instanceof UsageError) {
      setupError('http-parity', process.env.BASE_URL ?? '', error.message, {
        json,
        notes: [usage()],
      })
    }
    throw error
  }

  const normaliser = new Normaliser(normalisationConfig)

  if (allMode) {
    const sweep = await runSweep({
      baseUrl,
      legacyUrl,
      timeoutMs,
      concurrency,
      includeMutating,
      filters: selectedRoutes,
      normaliser,
      diff,
      json,
    })
    if (sweep.legacyNetworkErrors === sweep.total && sweep.total > 0) {
      setupError('http-parity --all', baseUrl, `legacy oracle unreachable: every request to ${legacyUrl} failed`, {
        json,
        notes: sweep.notes,
      })
    }
    if (sweep.candidateNetworkErrors === sweep.total && sweep.total > 0) {
      setupError('http-parity --all', baseUrl, `target unreachable: every request to ${baseUrl} failed`, {
        json,
        notes: sweep.notes,
      })
    }
    const report = buildReport({
      suite: 'http-parity --all',
      target: `${baseUrl} vs ${legacyUrl}`,
      startedAt,
      checks: sweep.checks,
      notes: sweep.notes,
    })
    finish(report, { json, diff, verbose, color })
  }

  let index: HttpFixtureEntry[]
  try {
    index = await loadHttpIndex(fixturesDir)
  } catch (error) {
    setupError('http-parity', baseUrl, (error as Error).message, { json })
  }

  if (selectedRoutes.length > 0) {
    const unknown = selectedRoutes.filter((route) => notFoundRoute(route, index))
    if (unknown.length > 0) {
      setupError(
        'http-parity',
        baseUrl,
        `unknown route(s): ${unknown.join(', ')}. Known slugs: ${index.map((e) => e.slug).join(', ')}`,
        { json },
      )
    }
  }

  const entries =
    selectedRoutes.length === 0
      ? index
      : index.filter((entry) => selectedRoutes.includes(entry.slug) || selectedRoutes.includes(entry.path))

  let fixtures: HttpResponseFixture[]
  try {
    fixtures = await loadHttpFixtures(fixturesDir, entries)
  } catch (error) {
    setupError('http-parity', baseUrl, (error as Error).message, { json })
  }

  const results: RouteResult[] = new Array(fixtures.length)
  let cursor = 0

  const runOne = async (fixture: HttpResponseFixture): Promise<RouteResult> => {
    const { entry, meta } = fixture
    const url = `${baseUrl}${entry.path}`
    let response: Response
    try {
      response = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: 'text/html,application/xhtml+xml',
          'accept-encoding': 'identity',
          'user-agent': 'DigiSilatLegacyHarness/1.0',
        },
      })
    } catch (error) {
      return {
        fixture,
        networkError: true,
        check: {
          name: entry.slug,
          path: entry.path,
          status: 'fail',
          detail: `request failed: ${(error as Error).message}`,
          expected: meta.status,
        },
      }
    }

    const problems: string[] = []
    let diffText: string | undefined
    let bodyOk = true

    const statusDeviation = FIXTURE_STATUS_DEVIATIONS[entry.slug]
    const allowedStatus =
      response.status === meta.status ||
      (statusDeviation?.allowed.includes(response.status) ?? false)
    if (!allowedStatus) {
      problems.push(`status ${response.status} != expected ${meta.status}`)
    }

    if (meta.kind === 'html' && response.status === 200 && meta.status === 200) {
      const live = normaliser.normalise(await response.text(), entry.slug)
      const expected = fixture.body ?? ''
      if (live !== expected) {
        bodyOk = false
        problems.push('body differs')
        diffText = firstLineDiff(expected, live, diff ? 3 : 1)
      }
      for (const [name, expectedValue] of Object.entries(meta.headers)) {
        const actualValue = headerValue(response.headers, name)
        if (actualValue !== expectedValue) {
          problems.push(
            `header ${name}: ${JSON.stringify(actualValue ?? null)} != ${JSON.stringify(expectedValue)}`,
          )
        }
      }
    } else if (meta.kind === 'non-html') {
      // Body is intentionally not captured for file exports (unstable DOCX
      // zip timestamps). The stable contract is status + content type.
      const contentType = headerValue(response.headers, 'content-type')
      const expectedContentType = meta.headers['content-type']
      if (expectedContentType !== undefined && contentType !== expectedContentType) {
        problems.push(
          `content-type ${JSON.stringify(contentType ?? null)} != ${JSON.stringify(expectedContentType)}`,
        )
      }
    } else if (meta.kind === 'error') {
      // Known legacy 500s: the Adonis debug page is not a UI contract and its
      // body was never captured, so only the status is compared (already
      // checked above).
    }

    const ok = problems.length === 0 && bodyOk
    return {
      fixture,
      networkError: false,
      check: {
        name: entry.slug,
        path: entry.path,
        status: ok ? 'pass' : 'fail',
        detail: ok
          ? `${meta.kind}, ${meta.status}, ${Buffer.byteLength(fixture.body ?? '')}B`
          : problems.join('; '),
        diff: diffText,
      },
    }
  }

  const worker = async (): Promise<void> => {
    while (true) {
      const slot = cursor++
      if (slot >= fixtures.length) return
      results[slot] = await runOne(fixtures[slot]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, fixtures.length) }, () => worker()))

  const checks: CheckResult[] = []
  const notes: string[] = []
  let networkErrors = 0
  for (const result of results) {
    if (result.networkError) networkErrors++
    checks.push(result.check)
  }

  if (networkErrors > 0) {
    notes.push(`${networkErrors}/${fixtures.length} route requests failed at the network level`)
  }
  const statusOnly = fixtures.filter((fixture) => fixture.meta.kind !== 'html')
  if (statusOnly.length > 0) {
    notes.push(
      `status-only comparison for: ${statusOnly
        .map((fixture) => `${fixture.entry.slug} (${fixture.meta.kind})`)
        .join(', ')} — body intentionally not captured`,
    )
  }

  if (networkErrors === fixtures.length && fixtures.length > 0) {
    setupError('http-parity', baseUrl, `target unreachable: every request to ${baseUrl} failed`, {
      json,
      notes,
    })
  }

  const report = buildReport({
    suite: 'http-parity',
    target: baseUrl,
    startedAt,
    checks,
    notes,
  })
  finish(report, { json, diff, verbose, color })
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error)
  process.stderr.write(`http-parity: unexpected error\n${message}\n`)
  process.exit(EXIT.setup)
})
