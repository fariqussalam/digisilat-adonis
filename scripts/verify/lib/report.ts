/**
 * Shared reporting primitives for the parity runners.
 *
 * Every runner produces the same JSON-serialisable `SuiteReport` so
 * `scripts/verify.sh`, CI, and humans consume one shape:
 *
 *   {
 *     suite, target, startedAt, durationMs,
 *     summary: { total, passed, failed, skipped, parityPercent },
 *     checks: [{ name, path?, status, detail?, diff?, expected?, actual? }],
 *     notes: string[],
 *     ok, exitCode
 *   }
 *
 * Human output goes to stdout; when `--json` is set the JSON document is the
 * only thing on stdout (human progress goes to stderr), so it can be piped to
 * `jq` or a CI artifact.
 */

import { EXIT, type ExitCode } from './cli'

export type CheckStatus = 'pass' | 'fail' | 'skip'

export interface CheckResult {
  name: string
  path?: string
  status: CheckStatus
  detail?: string
  /** First structural/byte diff, human readable (already redacted). */
  diff?: string
  expected?: unknown
  actual?: unknown
  /** Optional measurement, e.g. pixel-diff statistics. */
  stats?: Record<string, unknown>
}

export interface SuiteSummary {
  total: number
  passed: number
  failed: number
  skipped: number
  /** passed / (passed + failed) * 100, rounded to 2 decimals; null when nothing compared. */
  parityPercent: number | null
}

export interface SuiteReport {
  suite: string
  target: string
  startedAt: string
  durationMs: number
  summary: SuiteSummary
  checks: CheckResult[]
  notes: string[]
  /** Some fixtures are legitimately pending (phase not landed): exit 2, no failures. */
  notReady: boolean
  ok: boolean
  exitCode: ExitCode
}

export interface HumanPrintOptions {
  /** Print the full `diff` field (multi-line context) for failures. */
  diff: boolean
  /** Print passing checks too (default: only failures + one line per skip). */
  verbose: boolean
  color: boolean
}

const ANSI = {
  reset: '\u001b[0m',
  bold: '\u001b[1m',
  dim: '\u001b[2m',
  red: '\u001b[31m',
  green: '\u001b[32m',
  yellow: '\u001b[33m',
  cyan: '\u001b[36m',
} as const

export function makeColors(enabled: boolean) {
  const wrap = (code: string) => (text: string) => (enabled ? `${code}${text}${ANSI.reset}` : text)
  return {
    bold: wrap(ANSI.bold),
    dim: wrap(ANSI.dim),
    red: wrap(ANSI.red),
    green: wrap(ANSI.green),
    yellow: wrap(ANSI.yellow),
    cyan: wrap(ANSI.cyan),
  }
}

export type Colors = ReturnType<typeof makeColors>

export function useColor(stream: NodeJS.WriteStream = process.stdout): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return false
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== '') return true
  return Boolean(stream.isTTY)
}

export function summarise(checks: readonly CheckResult[]): SuiteSummary {
  let passed = 0
  let failed = 0
  let skipped = 0
  for (const check of checks) {
    if (check.status === 'pass') passed++
    else if (check.status === 'fail') failed++
    else skipped++
  }
  const compared = passed + failed
  const parityPercent = compared === 0 ? null : Math.round((passed / compared) * 10_000) / 100
  return { total: checks.length, passed, failed, skipped, parityPercent }
}

export function buildReport(args: {
  suite: string
  target: string
  startedAt: string
  checks: CheckResult[]
  notes?: string[]
  /** Force a setup-error exit code while still emitting a structured report. */
  setupError?: boolean
  /** Some fixtures are legitimately NOT-READY (pending phase): exit 2 if no real failures. */
  notReady?: boolean
}): SuiteReport {
  const summary = summarise(args.checks)
  const exitCode: ExitCode = args.setupError
    ? EXIT.setup
    : summary.failed > 0
      ? EXIT.mismatch
      : args.notReady
        ? EXIT.setup
        : EXIT.ok
  return {
    suite: args.suite,
    target: args.target,
    startedAt: args.startedAt,
    durationMs: Math.max(0, Date.now() - Date.parse(args.startedAt)),
    summary,
    checks: args.checks,
    notes: args.notes ?? [],
    notReady: Boolean(args.notReady),
    ok: exitCode === EXIT.ok,
    exitCode,
  }
}

function formatDetail(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

export function printHuman(report: SuiteReport, options: HumanPrintOptions): void {
  const color = makeColors(options.color)
  const statusColor =
    report.exitCode === EXIT.ok ? color.green : report.exitCode === EXIT.setup ? color.yellow : color.red
  const outcomeLabel = report.ok
    ? 'OK'
    : report.exitCode === EXIT.setup
      ? report.notReady
        ? 'NOT READY'
        : 'SETUP ERROR'
      : 'FAILED'

  process.stdout.write(
    `\n${color.bold(report.suite)}${report.target ? color.dim(` → ${report.target}`) : ''}\n`,
  )

  for (const check of report.checks) {
    const label =
      check.status === 'pass'
        ? color.green('PASS')
        : check.status === 'fail'
          ? color.red('FAIL')
          : color.yellow('SKIP')
    const name = check.path ? `${check.name} ${color.dim(check.path)}` : check.name
    if (check.status === 'pass' && !options.verbose) continue
    process.stdout.write(`  ${label} ${name}${check.detail ? color.dim(` — ${check.detail}`) : ''}\n`)
    if (check.status === 'fail' && check.diff && options.diff) {
      for (const line of check.diff.split('\n')) {
        process.stdout.write(`       ${color.dim('│')} ${line}\n`)
      }
    }
    if (check.status === 'fail' && check.stats && !check.diff) {
      process.stdout.write(`       ${color.dim('│')} ${formatDetail(check.stats)}\n`)
    }
  }

  for (const note of report.notes) {
    process.stdout.write(`  ${color.cyan('note')} ${note}\n`)
  }

  const s = report.summary
  const parity = s.parityPercent === null ? 'n/a' : `${s.parityPercent.toFixed(2)}%`
  const line = `  ${statusColor(outcomeLabel)}` +
    ` — ${s.passed}/${s.passed + s.failed} matched (${parity})` +
    (s.skipped ? `, ${s.skipped} skipped` : '') +
    ` in ${(report.durationMs / 1000).toFixed(2)}s`
  process.stdout.write(`${line}\n`)
}

/** Emit the JSON report; when `--json` is set this is the only stdout output. */
export function printJsonReport(report: SuiteReport): void {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
}

/**
 * Finish a run: print the report (human or JSON) and exit with the right code.
 * Never returns.
 */
export function finish(
  report: SuiteReport,
  options: { json: boolean; diff: boolean; verbose?: boolean; color?: boolean },
): never {
  if (options.json) {
    printJsonReport(report)
  } else {
    printHuman(report, {
      diff: options.diff,
      verbose: options.verbose ?? false,
      color: options.color ?? useColor(),
    })
  }
  process.exit(report.exitCode)
}

/**
 * Report a setup error (bad fixtures, unreachable target, missing adapter).
 * Still emits a structured report so `--json` consumers can parse it.
 */
export function setupError(
  suite: string,
  target: string,
  message: string,
  options: { json?: boolean; exitCode?: ExitCode; notes?: string[] } = {},
): never {
  const startedAt = new Date().toISOString()
  const report = buildReport({
    suite,
    target,
    startedAt,
    checks: [{ name: 'setup', status: 'fail', detail: message }],
    notes: options.notes,
    setupError: true,
  })
  if (options.json) {
    printJsonReport(report)
  } else {
    const color = makeColors(useColor())
    process.stdout.write(`\n${color.bold(suite)}\n  ${color.yellow('SETUP ERROR')} ${message}\n`)
    for (const note of report.notes) process.stdout.write(`  ${color.cyan('note')} ${note}\n`)
  }
  process.exit(options.exitCode ?? EXIT.setup)
}

/** Compact one-line result, used by scripts/verify.sh style aggregators. */
export function reportOneLine(report: SuiteReport): string {
  const s = report.summary
  const parity = s.parityPercent === null ? 'n/a' : `${s.parityPercent.toFixed(2)}%`
  return `${s.passed}/${s.passed + s.failed} (${parity})`
}
