#!/usr/bin/env bun
/**
 * Socket.IO parity: replay the 6 captured scenarios against a base URL with
 * socket.io-client@4.1.3 (the version used by the legacy harness capture) and
 * deep-compare the received payloads.
 *
 *   bun scripts/verify/socket-parity.ts --base-url http://127.0.0.1:13333
 *   bun scripts/verify/socket-parity.ts --base-url http://127.0.0.1:3000 --diff
 *   bun scripts/verify/socket-parity.ts --base-url ... --concurrency 10
 *
 * REPLAY ORDER IS PART OF THE FIXTURE. The captured scenarios share one
 * throwaway DB and two of them mutate it: `kontrol-ronde` sets ronde=2 and
 * `input-skor` then observes ronde=2 with an extra penilaian entry. Replaying
 * `input-skor` before `kontrol-ronde` (e.g. in alphabetical order) can never
 * match. The order below is the capture order from
 * scripts/legacy-harness/capture-sockets.js.
 *
 * STATE: run this suite against a FRESH app/DB. Mutating scenarios are not
 * idempotent; a second run against the same instance will differ. Restart the
 * oracle (`scripts/legacy-harness/run.sh`) or reseed the new app
 * (`bun run db:seed`) before this suite. `--skip-mutating` runs read-only
 * scenarios only.
 *
 * `--concurrency N` adds a lost-update test: N parallel `input-skor` emits from
 * one client, then read the match back and prove every entry survived. Legacy
 * fails this by design (JSON read-modify-write); the rewrite's transactional
 * scoring must pass it. It is off by default so the self-test against the
 * legacy oracle can stay green.
 */

import { io as socketIoClient } from 'socket.io-client'
import { UsageError, intOption, parseArgv } from './lib/cli'
import { compareValues, formatDiffs, toJsonSafe } from './lib/compare'
import {
  defaultSocketFixturesDir,
  loadSocketFixture,
  loadSocketIndex,
  resolveFromRepo,
  type SocketFixture,
  type SocketFixtureEntry,
} from './lib/fixtures'
import { buildReport, finish, setupError, useColor, type CheckResult } from './lib/report'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Socket = any

const REPLAY_ORDER = [
  'tanding-get-data',
  'tanding-timer-command',
  'tanding-kontrol-ronde',
  'tanding-input-skor',
  'seni-get-data',
  'tanding-refresh-pertandingan',
]

const MUTATING = new Set(['tanding-kontrol-ronde', 'tanding-input-skor'])

function usage(): string {
  return `Usage: bun scripts/verify/socket-parity.ts --base-url <url> [options]

Options:
  --base-url <url>       Target app (also BASE_URL env)
  --fixtures-dir <dir>   Socket fixtures (default fixtures/legacy/socket)
  --scenarios <a,b,c>    Only these scenario names
  --concurrency <n>      Lost-update test: n parallel input-skor emits (off by default)
  --concurrency-only     Skip the recorded scenarios, run only --concurrency
  --match-id <id>        Match for the concurrency test (default 13)
  --skip-mutating        Skip kontrol-ronde / input-skor (fresh state not required)
  --transport <t>        websocket (default) or polling,websocket
  --timeout <ms>         Per-scenario timeout (default 10000)
  --json                 Machine-readable report on stdout
  --diff                 Include the first structural differences
  --verbose              Print passing scenarios too`
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms waiting for ${label}`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  }) as Promise<T>
}

function connect(baseUrl: string, query: Record<string, unknown>, transports: string[], timeoutMs: number): Socket {
  // socket.io-client@4.1.3 is the exact client version the legacy harness used
  // for capture (protocol v5 / engine.io v4), so payload shapes are identical.
  return socketIoClient(baseUrl, {
    query,
    transports,
    reconnection: false,
    forceNew: true,
    timeout: timeoutMs,
  } as never)
}

function waitForConnect(socket: Socket, ms: number, label: string): Promise<void> {
  return withTimeout(
    new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve())
      socket.once('connect_error', (error: Error) => reject(error))
    }),
    ms,
    `connect ${label}`,
  )
}

/** Resolve with the argument list of the next `event` emission. */
function waitForEvent(socket: Socket, event: string, ms: number): Promise<unknown[]> {
  return withTimeout(
    new Promise<unknown[]>((resolve) => {
      socket.once(event, (...args: unknown[]) => resolve(args))
    }),
    ms,
    event,
  )
}

function payloadFromArgs(args: readonly unknown[]): unknown {
  // Mirrors capture-sockets.js: no args -> null, one arg -> the arg, many -> array.
  return args.length === 0 ? null : args.length === 1 ? args[0] : args
}

interface ReplayOutcome {
  event: string
  payload: unknown
}

async function replayScenario(
  baseUrl: string,
  fixture: SocketFixture,
  transports: string[],
  timeoutMs: number,
): Promise<ReplayOutcome> {
  if (fixture.query && typeof fixture.query === 'object' && 'listener' in fixture.query) {
    // refresh-pertandingan: client B (trigger room) fans `refresh` out to every
    // room whose name contains the id, observed by client A (listener room).
    const listenerQuery = fixture.query.listener as Record<string, unknown>
    const triggerQuery = fixture.query.trigger as Record<string, unknown>
    const listener = connect(baseUrl, listenerQuery, transports, timeoutMs)
    const trigger = connect(baseUrl, triggerQuery, transports, timeoutMs)
    try {
      await Promise.all([
        waitForConnect(listener, timeoutMs, 'listener'),
        waitForConnect(trigger, timeoutMs, 'trigger'),
      ])
      const received = waitForEvent(listener, fixture.receive.event, timeoutMs)
      trigger.emit(fixture.emit.event, fixture.emit.payload)
      return { event: fixture.receive.event, payload: payloadFromArgs(await received) }
    } finally {
      listener.close()
      trigger.close()
    }
  }

  const socket = connect(baseUrl, fixture.query, transports, timeoutMs)
  try {
    await waitForConnect(socket, timeoutMs, fixture.query.type ? String(fixture.query.type) : 'socket')
    const received = waitForEvent(socket, fixture.receive.event, timeoutMs)
    socket.emit(fixture.emit.event, fixture.emit.payload)
    return { event: fixture.receive.event, payload: payloadFromArgs(await received) }
  } finally {
    socket.close()
  }
}

interface ConcurrencyOutcome {
  baseline: number
  broadcastCount: number
  finalCount: number
  expectedCount: number
  missingMarkers: number
  duplicateMarkers: number
  judge: number
  requested: number
}

/**
 * Emit N `input-skor` events concurrently and verify the server kept every
 * entry (the legacy implementation loses updates because it rewrites a JSON
 * blob per event).
 */
async function runConcurrency(
  baseUrl: string,
  matchId: number,
  n: number,
  judge: number,
  transports: string[],
  timeoutMs: number,
): Promise<ConcurrencyOutcome> {
  const socket = connect(
    baseUrl,
    { type: 'tanding', pertandinganId: String(matchId) },
    transports,
    timeoutMs,
  )
  try {
    await waitForConnect(socket, timeoutMs, 'concurrency socket')

    const readMatch = async (): Promise<Record<string, unknown>> => {
      const received = waitForEvent(socket, 'data-pertandingan', timeoutMs)
      socket.emit('get-data-pertandingan', { pertandinganId: matchId })
      return payloadFromArgs(await received) as Record<string, unknown>
    }

    const countForJudge = (payload: Record<string, unknown>): number => {
      const dewan = payload.dewanJuri as Record<string, { penilaian?: unknown[] }> | undefined
      const entries = dewan?.[String(judge)]?.penilaian
      return Array.isArray(entries) ? entries.length : 0
    }

    const baselinePayload = await readMatch()
    const baseline = countForJudge(baselinePayload)

    let broadcastCount = 0
    const onBroadcast = (): void => {
      broadcastCount++
    }
    socket.on('data-pertandingan', onBroadcast)

    const emits = Array.from({ length: n }, (_, index) => {
      const marker = `verify-concurrency-${index + 1}`
      socket.emit('input-skor', {
        pertandinganId: matchId,
        nomorJuri: judge,
        nilai: { sudut: 'merah', nilai: 1, ronde: 1, nilaiString: marker },
      })
    })
    await Promise.all(emits)

    // Wait until all broadcasts arrive (or the timeout) before reading back.
    const deadline = Date.now() + timeoutMs
    while (broadcastCount < n && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    socket.off('data-pertandingan', onBroadcast)
    // Give the last write a moment to commit before the read.
    await new Promise((resolve) => setTimeout(resolve, 100))

    const finalPayload = await readMatch()
    const entries = (finalPayload.dewanJuri as Record<string, { penilaian?: Array<Record<string, unknown>> }>)?.[
      String(judge)
    ]?.penilaian
    const list = Array.isArray(entries) ? entries : []
    const markers = list.map((entry) => String(entry?.nilaiString ?? ''))
    const expectedMarkers = Array.from({ length: n }, (_, index) => `verify-concurrency-${index + 1}`)
    let missingMarkers = 0
    let duplicateMarkers = 0
    for (const marker of expectedMarkers) {
      const count = markers.filter((candidate) => candidate === marker).length
      if (count === 0) missingMarkers++
      if (count > 1) duplicateMarkers++
    }

    return {
      baseline,
      broadcastCount,
      finalCount: list.length,
      expectedCount: baseline + n,
      missingMarkers,
      duplicateMarkers,
      judge,
      requested: n,
    }
  } finally {
    socket.close()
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

  let baseUrl: string
  let fixturesDir: string
  let timeoutMs: number
  let concurrency: number
  let matchId: number
  let judge: number
  let transports: string[]
  let selected: string[]
  try {
    baseUrl = cli.require('base-url', 'BASE_URL').replace(/\/+$/, '')
    fixturesDir = resolveFromRepo(cli.get('fixtures-dir') ?? defaultSocketFixturesDir())
    timeoutMs = intOption(cli, 'timeout', 10_000, 500, 120_000)
    concurrency = intOption(cli, 'concurrency', 0, 0, 100)
    matchId = intOption(cli, 'match-id', 13, 1, 1_000_000)
    judge = intOption(cli, 'judge', 5, 1, 5)
    transports = (cli.get('transport') ?? 'websocket')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
    selected = cli.getList('scenarios')
  } catch (error) {
    if (error instanceof UsageError) setupError('socket-parity', process.env.BASE_URL ?? '', error.message, { json })
    throw error
  }

  let index: SocketFixtureEntry[]
  try {
    index = await loadSocketIndex(fixturesDir)
  } catch (error) {
    setupError('socket-parity', baseUrl, (error as Error).message, { json })
  }

  if (selected.length > 0) {
    const unknown = selected.filter((name) => !index.some((entry) => entry.name === name))
    if (unknown.length > 0) {
      setupError(
        'socket-parity',
        baseUrl,
        `unknown scenario(s): ${unknown.join(', ')}. Known: ${index.map((entry) => entry.name).join(', ')}`,
        { json },
      )
    }
  }

  const ordered = [
    ...REPLAY_ORDER.filter((name) => index.some((entry) => entry.name === name)),
    ...index.map((entry) => entry.name).filter((name) => !REPLAY_ORDER.includes(name)).sort(),
  ]
  const names = ordered.filter((name) => selected.length === 0 || selected.includes(name))
  const skipMutating = cli.has('skip-mutating')
  const concurrencyOnly = cli.has('concurrency-only')

  const checks: CheckResult[] = []
  const notes: string[] = [
    `replay order: ${ordered.join(' → ')}`,
    'mutating scenarios require a fresh app/DB (oracle: restart run.sh; new app: bun run db:seed)',
  ]
  let connected = 0
  let connectFailures = 0

  if (!concurrencyOnly) {
    for (const name of names) {
      const entry = index.find((candidate) => candidate.name === name)!
      if (skipMutating && MUTATING.has(name)) {
        checks.push({ name, status: 'skip', detail: 'mutating scenario skipped (--skip-mutating)' })
        continue
      }

      let fixture: SocketFixture
      try {
        fixture = await loadSocketFixture(fixturesDir, name)
      } catch (error) {
        checks.push({ name, status: 'fail', detail: (error as Error).message })
        continue
      }

      try {
        const outcome = await replayScenario(baseUrl, fixture, transports, timeoutMs)
        connected++
        if (outcome.event !== fixture.receive.event) {
          checks.push({
            name,
            status: 'fail',
            detail: `received event ${outcome.event} != expected ${fixture.receive.event}`,
          })
          continue
        }
        const diffs = compareValues(fixture.receive.payload, toJsonSafe(outcome.payload))
        if (diffs.length === 0) {
          checks.push({
            name,
            status: 'pass',
            detail: `${fixture.emit.event} → ${fixture.receive.event}`,
          })
        } else {
          checks.push({
            name,
            status: 'fail',
            detail: `${diffs.length} payload difference(s) on ${fixture.receive.event}`,
            diff: formatDiffs(diffs),
          })
        }
      } catch (error) {
        connectFailures++
        checks.push({
          name,
          status: 'fail',
          detail: `${fixture.emit.event}: ${(error as Error).message}`,
        })
      }
    }

  }

  if (concurrency > 0) {
    try {
      const outcome = await runConcurrency(baseUrl, matchId, concurrency, judge, transports, timeoutMs)
      const ok =
        outcome.finalCount === outcome.expectedCount &&
        outcome.missingMarkers === 0 &&
        outcome.duplicateMarkers === 0
      checks.push({
        name: `input-skor concurrency ×${concurrency}`,
        status: ok ? 'pass' : 'fail',
        detail: ok
          ? `${outcome.requested} parallel emits, ${outcome.finalCount - outcome.baseline} new entries kept`
          : `expected ${outcome.expectedCount} entries, got ${outcome.finalCount} (missing markers ${outcome.missingMarkers}, duplicates ${outcome.duplicateMarkers})`,
        stats: outcome as unknown as Record<string, unknown>,
      })
      notes.push(
        `concurrency used juri ${judge} on match ${matchId}; legacy is expected to FAIL this check (known lost-update bug), the rewrite must pass`,
      )
    } catch (error) {
      connectFailures++
      checks.push({
        name: `input-skor concurrency ×${concurrency}`,
        status: 'fail',
        detail: `concurrency test failed: ${(error as Error).message}`,
      })
    }
  }

  if (checks.length === 0) {
    setupError('socket-parity', baseUrl, 'no scenarios selected (use --scenarios or --concurrency)', { json })
  }

  if (connected === 0 && connectFailures > 0 && !concurrencyOnly) {
    setupError('socket-parity', baseUrl, `could not connect to ${baseUrl} in any scenario`, {
      json,
      notes,
    })
  }

  const report = buildReport({
    suite: 'socket-parity',
    target: baseUrl,
    startedAt,
    checks,
    notes,
  })
  finish(report, { json, diff, verbose, color })
}

main().catch((error) => {
  process.stderr.write(`socket-parity: unexpected error\n${(error as Error).stack ?? error}\n`)
  process.exit(2)
})
