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
 * Exit codes: 0 all match · 1 mismatch · 2 setup error (missing fixtures,
 * unknown route, unreachable target).
 *
 * Normalisation: the four Shield CSRF token markup forms are masked exactly as
 * `scripts/legacy-harness/capture-routes.js` did.  Additional masks are only
 * allowed through `--normalisations <file>` (documented in lib/normalise.ts).
 */

import { UsageError, EXIT, intOption, parseArgv } from './lib/cli'
import {
  loadHttpFixtures,
  loadHttpIndex,
  defaultHttpFixturesDir,
  resolveFromRepo,
  readJsonFile,
  type HttpFixtureEntry,
  type HttpResponseFixture,
} from './lib/fixtures'
import {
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
  --routes <a,b,c>        Only these fixture slugs or exact paths
  --normalisations <file> Extra mask rules (JSON; see lib/normalise.ts)
  --timeout <ms>          Per-request timeout (default 15000)
  --concurrency <n>       Parallel requests (default 4)
  --json                  Machine-readable report on stdout
  --diff                  Show first body difference with context
  --verbose               Print passing routes too`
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

  try {
    baseUrl = cli.require('base-url', 'BASE_URL').replace(/\/+$/, '')
    fixturesDir = resolveFromRepo(cli.get('fixtures-dir') ?? defaultHttpFixturesDir())
    timeoutMs = intOption(cli, 'timeout', 15_000, 100, 300_000)
    concurrency = intOption(cli, 'concurrency', 4, 1, 32)
    selectedRoutes = cli.getList('routes')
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

  const normaliser = new Normaliser(normalisationConfig)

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

    if (response.status !== meta.status) {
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
