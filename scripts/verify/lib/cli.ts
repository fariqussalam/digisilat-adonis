/**
 * Tiny argv parser shared by every parity runner.
 *
 * Supported forms:
 *   --flag                -> true
 *   --flag=value          -> "value"
 *   --flag value          -> "value" (unless the next token starts with `--`)
 *   --no-flag             -> false
 *   positional            -> positionals[]
 *
 * Deliberately dependency-free: the verify harness must run under plain Bun
 * without adding anything to package.json (dependencies are frozen).
 */

export const EXIT = {
  ok: 0,
  mismatch: 1,
  setup: 2,
} as const

export type ExitCode = (typeof EXIT)[keyof typeof EXIT]

export class UsageError extends Error {
  override name = 'UsageError'
}

export interface Cli {
  readonly flags: ReadonlyMap<string, string | boolean>
  readonly positionals: readonly string[]
  has(name: string): boolean
  get(name: string): string | undefined
  /** Comma-separated list; also accepts repeated flags. */
  getList(name: string): string[]
  /** Resolve a flag or fall back to an environment variable. */
  getOrEnv(name: string, envName: string): string | undefined
  require(name: string, envName?: string): string
}

export function parseArgv(argv: readonly string[]): Cli {
  const flags = new Map<string, string | boolean>()
  const positionals: string[] = []

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!
    if (!token.startsWith('--')) {
      positionals.push(token)
      continue
    }
    const body = token.slice(2)
    if (body.length === 0) continue

    const eq = body.indexOf('=')
    if (eq !== -1) {
      flags.set(body.slice(0, eq), body.slice(eq + 1))
      continue
    }

    if (body.startsWith('no-')) {
      flags.set(body.slice(3), false)
      continue
    }

    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(body, next)
      i++
    } else {
      flags.set(body, true)
    }
  }

  const get = (name: string): string | undefined => {
    const value = flags.get(name)
    if (value === undefined || value === false) return undefined
    return value === true ? '' : value
  }

  const getList = (name: string): string[] => {
    const value = get(name)
    if (value === undefined) return []
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0)
  }

  return {
    flags,
    positionals,
    has: (name) => flags.has(name) && flags.get(name) !== false,
    get,
    getList,
    getOrEnv: (name, envName) => get(name) ?? process.env[envName],
    require: (name, envName) => {
      const value = get(name) ?? (envName ? process.env[envName] : undefined)
      if (value === undefined || value.length === 0) {
        const envHint = envName ? ` or set ${envName}` : ''
        throw new UsageError(`missing required option --${name}${envHint}`)
      }
      return value
    },
  }
}

/** Parse an integer option with range validation. */
export function intOption(cli: Cli, name: string, fallback: number, min = 1, max = 10_000): number {
  const raw = cli.get(name)
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new UsageError(`--${name} must be an integer between ${min} and ${max} (got ${JSON.stringify(raw)})`)
  }
  return value
}
