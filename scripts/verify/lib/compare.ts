/**
 * Structural comparison used by the service/socket/DB parity runners.
 *
 * Legacy fixtures contain two sentinels produced by the capture harness:
 *   __CAPTURE_TIME__  matches any timestamp written at capture/run time
 *   __CSRF_TOKEN__    matches any non-empty token
 *
 * Everything else is compared strictly (types included): ids that legacy
 * JSON emitted as numbers must stay numbers, `"1"` must not silently match 1.
 * That strictness is intentional — the fixtures are the frozen contract.
 */

export const CAPTURE_TIME = '__CAPTURE_TIME__'
export const CSRF_TOKEN = '__CSRF_TOKEN__'

const TIMESTAMP_RE = /^20\d\d-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/

export interface ValueDiff {
  path: string
  kind: 'missing' | 'extra' | 'type' | 'value' | 'wildcard'
  message: string
  expected?: unknown
  actual?: unknown
}

export interface CompareOptions {
  /** Compare objects with extra keys in `actual` as failures (default true). */
  strictKeys?: boolean
  /** Maximum number of diffs returned (default 20). */
  limit?: number
}

export function formatPath(path: readonly (string | number)[]): string {
  let out = '$'
  for (const part of path) {
    if (typeof part === 'number') out += `[${part}]`
    else if (/^[A-Za-z_$][\w$]*$/.test(part)) out += `.${part}`
    else out += `[${JSON.stringify(part)}]`
  }
  return out
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function matchesWildcard(expected: unknown, actual: unknown): boolean | null {
  if (expected === CAPTURE_TIME) {
    // An adapter may legitimately pass the sentinel through (e.g. a fixture
    // replay used to self-test the harness), so accept it verbatim too.
    return actual === CAPTURE_TIME || (typeof actual === 'string' && TIMESTAMP_RE.test(actual))
  }
  if (expected === CSRF_TOKEN) {
    return actual === CSRF_TOKEN || (typeof actual === 'string' && actual.length > 0)
  }
  return null
}

function describe(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'bigint') return `${value}n`
  try {
    const json = JSON.stringify(value)
    return json.length > 180 ? `${json.slice(0, 177)}…` : json
  } catch {
    return String(value)
  }
}

function walk(
  expected: unknown,
  actual: unknown,
  path: (string | number)[],
  out: ValueDiff[],
  options: Required<Pick<CompareOptions, 'strictKeys' | 'limit'>>,
): void {
  if (out.length >= options.limit) return

  const wildcard = matchesWildcard(expected, actual)
  if (wildcard !== null) {
    if (!wildcard) {
      out.push({
        path: formatPath(path),
        kind: 'wildcard',
        message: `expected wildcard ${describe(expected)} but got ${describe(actual)}`,
        expected,
        actual,
      })
    }
    return
  }

  if (expected === actual) return
  if (Number.isNaN(expected) && Number.isNaN(actual)) return

  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) {
      out.push({
        path: formatPath(path),
        kind: 'value',
        message: `array length ${actual.length} != expected ${expected.length}`,
        expected: expected.length,
        actual: actual.length,
      })
    }
    const length = Math.min(expected.length, actual.length)
    for (let i = 0; i < length; i++) {
      walk(expected[i], actual[i], [...path, i], out, options)
      if (out.length >= options.limit) return
    }
    return
  }

  if (isPlainObject(expected) && isPlainObject(actual)) {
    const expectedKeys = Object.keys(expected)
    const actualKeys = Object.keys(actual)
    for (const key of expectedKeys) {
      if (!Object.prototype.hasOwnProperty.call(actual, key)) {
        out.push({
          path: formatPath([...path, key]),
          kind: 'missing',
          message: `missing key (expected ${describe(expected[key])})`,
          expected: expected[key],
        })
        if (out.length >= options.limit) return
        continue
      }
      walk(expected[key], actual[key], [...path, key], out, options)
      if (out.length >= options.limit) return
    }
    if (options.strictKeys) {
      for (const key of actualKeys) {
        if (!Object.prototype.hasOwnProperty.call(expected, key)) {
          out.push({
            path: formatPath([...path, key]),
            kind: 'extra',
            message: `unexpected extra key (${describe(actual[key])})`,
            actual: actual[key],
          })
          if (out.length >= options.limit) return
        }
      }
    }
    return
  }

  const typeOfExpected = expected === null ? 'null' : typeof expected
  const typeOfActual = actual === null ? 'null' : typeof actual
  if (typeOfExpected !== typeOfActual) {
    out.push({
      path: formatPath(path),
      kind: 'type',
      message: `type ${typeOfActual} != expected ${typeOfExpected} (${describe(actual)} vs ${describe(expected)})`,
      expected,
      actual,
    })
    return
  }

  out.push({
    path: formatPath(path),
    kind: 'value',
    message: `value ${describe(actual)} != expected ${describe(expected)}`,
    expected,
    actual,
  })
}

/** Return up to `limit` structural differences (empty array == equal). */
export function compareValues(expected: unknown, actual: unknown, options: CompareOptions = {}): ValueDiff[] {
  const out: ValueDiff[] = []
  walk(expected, actual, [], out, {
    strictKeys: options.strictKeys ?? true,
    limit: options.limit ?? 20,
  })
  return out
}

export function deepEqual(expected: unknown, actual: unknown, options: CompareOptions = {}): boolean {
  return compareValues(expected, actual, { ...options, limit: 1 }).length === 0
}

/** Render the first N diffs as a compact multi-line block. */
export function formatDiffs(diffs: readonly ValueDiff[], max = 5): string {
  const shown = diffs.slice(0, max).map((diff) => `${diff.path}: ${diff.message}`)
  const more = diffs.length > max ? `\n… ${diffs.length - max} more difference(s)` : ''
  return shown.join('\n') + more
}

/**
 * Convert a value returned by the new app (bun:sqlite / Drizzle / Date /
 * BigInt) into JSON-compatible legacy-shaped data.
 *
 * - BigInt (bun:sqlite integer) -> number when safe, else string
 * - Date -> `YYYY-MM-DD HH:mm:ss` in Asia/Jakarta (the legacy app timezone)
 * - undefined -> null (legacy payloads never contain undefined keys)
 * - Uint8Array -> { $bytes: base64 } so a blob mismatch is still readable
 */
export function toJsonSafe(value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === 'bigint') {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(value)
      : value.toString()
  }
  if (value instanceof Date) return formatJakarta(value)
  if (value instanceof Uint8Array) return { $bytes: Buffer.from(value).toString('base64') }
  if (Array.isArray(value)) return value.map((entry) => toJsonSafe(entry))
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = toJsonSafe(entry)
    }
    return out
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null
  return value
}

/**
 * Legacy service fixtures are raw Lucid model dumps for some lists
 * (`kategori-seni-list`): each row is
 *   { "__setters__": […], "$attributes": {...}, "$persisted": true,
 *     "$originalAttributes": {...}, "$relations": {}, … }
 * That is a serialisation artefact, not the API contract. The fixture side is
 * normalised by hoisting `$attributes` (recursively) and merging `$relations`
 * (also recursively); every other `$*`/`__setters__` key is dropped.
 *
 * Applied to service fixtures only — HTTP/socket payloads are already plain.
 */
export function normaliseLucidDump(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => normaliseLucidDump(entry))
  if (!isPlainObject(value)) return value

  const attributes = (value as Record<string, unknown>).$attributes
  if (isPlainObject(attributes)) {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(attributes)) out[key] = normaliseLucidDump(entry)
    const relations = (value as Record<string, unknown>).$relations
    if (isPlainObject(relations)) {
      for (const [key, entry] of Object.entries(relations)) out[key] = normaliseLucidDump(entry)
    }
    return out
  }

  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) out[key] = normaliseLucidDump(entry)
  return out
}

const jakartaFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

export function formatJakarta(date: Date): string {
  const parts = Object.fromEntries(
    jakartaFormatter.formatToParts(date).map((part) => [part.type, part.value]),
  ) as Record<string, string>
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}
