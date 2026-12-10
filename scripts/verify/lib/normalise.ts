/**
 * Response normalisation for HTTP parity.
 *
 * The golden fixtures were produced by scripts/legacy-harness/capture-routes.js,
 * which masks the only genuinely per-request bytes of a legacy page: the Shield
 * CSRF token (four markup forms).  The same four substitutions are applied to
 * the live response before diffing, nothing else.
 *
 * Every additional mask must be justified and per-slug, because "same engine ⇒
 * byte-identical markup" is the contract (REWRITE_PLAN §3).  Use
 * `--normalisations <file>` with this shape only for values that are genuinely
 * request-scoped, e.g.:
 *
 *   {
 *     "global":  [{ "pattern": "≈\\d+ ms", "replacement": "__DURATION__" }],
 *     "slugs": { "index": [{ "pattern": "tanggal_pertandingan[^<]*", "replacement": "__TANGGAL__" }] }
 *   }
 *
 * Rules are `new RegExp(pattern, flags)` + `String.replace`; an invalid regex
 * is a setup error (never silently ignored).
 */

import { UsageError } from './cli'

export interface NormalisationRule {
  pattern: string
  replacement: string
  flags?: string
  comment?: string
}

export interface NormalisationConfig {
  global: NormalisationRule[]
  slugs: Record<string, NormalisationRule[]>
}

const CSRF_RULES: readonly [RegExp, string][] = [
  [/data-csrf="[^"]*"/g, 'data-csrf="__CSRF_TOKEN__"'],
  [/(name="_csrf" value=")[^"]*"/g, '$1__CSRF_TOKEN__"'],
  [/(name="csrf" value=")[^"]*"/g, '$1__CSRF_TOKEN__"'],
  [/(name="csrf-token" content=")[^"]*"/g, '$1__CSRF_TOKEN__"'],
]

export const BUILTIN_NORMALISATIONS: readonly NormalisationRule[] = CSRF_RULES.map(
  ([regex, replacement]) => ({
    pattern: regex.source,
    replacement,
    flags: regex.flags,
    comment: 'shield CSRF token issued per request',
  }),
)

function compile(rules: readonly NormalisationRule[], where: string): [RegExp, string][] {
  return rules.map((rule, index) => {
    try {
      return [new RegExp(rule.pattern, rule.flags ?? 'g'), rule.replacement] as [RegExp, string]
    } catch (error) {
      throw new UsageError(
        `invalid normalisation rule ${where}[${index}] (${rule.pattern}): ${(error as Error).message}`,
      )
    }
  })
}

export class Normaliser {
  private readonly global: [RegExp, string][]
  private readonly perSlug = new Map<string, [RegExp, string][]>()

  constructor(config?: NormalisationConfig | null) {
    const globalRules = [...BUILTIN_NORMALISATIONS, ...(config?.global ?? [])]
    this.global = compile(globalRules, 'global')
    for (const [slug, rules] of Object.entries(config?.slugs ?? {})) {
      this.perSlug.set(slug, compile(rules, `slugs.${slug}`))
    }
  }

  normalise(html: string, slug: string): string {
    let out = html
    for (const [regex, replacement] of this.global) out = out.replace(regex, replacement)
    const rules = this.perSlug.get(slug)
    if (rules) {
      for (const [regex, replacement] of rules) out = out.replace(regex, replacement)
    }
    return out
  }
}

export function validateNormalisationConfig(value: unknown, source: string): NormalisationConfig {
  if (value === null || typeof value !== 'object') {
    throw new UsageError(`${source}: expected an object with optional "global" and "slugs"`)
  }
  const record = value as Record<string, unknown>
  const checkRules = (rules: unknown, where: string): NormalisationRule[] => {
    if (rules === undefined) return []
    if (!Array.isArray(rules)) throw new UsageError(`${source}: ${where} must be an array`)
    return rules.map((rule, index) => {
      if (rule === null || typeof rule !== 'object') {
        throw new UsageError(`${source}: ${where}[${index}] must be an object`)
      }
      const entry = rule as Record<string, unknown>
      if (typeof entry.pattern !== 'string' || typeof entry.replacement !== 'string') {
        throw new UsageError(`${source}: ${where}[${index}] requires string "pattern" and "replacement"`)
      }
      if (entry.flags !== undefined && typeof entry.flags !== 'string') {
        throw new UsageError(`${source}: ${where}[${index}].flags must be a string`)
      }
      return {
        pattern: entry.pattern,
        replacement: entry.replacement,
        flags: entry.flags as string | undefined,
        comment: typeof entry.comment === 'string' ? entry.comment : undefined,
      }
    })
  }

  const slugsRaw = record.slugs ?? {}
  if (slugsRaw === null || typeof slugsRaw !== 'object' || Array.isArray(slugsRaw)) {
    throw new UsageError(`${source}: "slugs" must be an object keyed by fixture slug`)
  }
  const slugs: Record<string, NormalisationRule[]> = {}
  for (const [slug, rules] of Object.entries(slugsRaw as Record<string, unknown>)) {
    slugs[slug] = checkRules(rules, `slugs.${slug}`)
  }
  return { global: checkRules(record.global, 'global'), slugs }
}

/**
 * Headers compared for HTML pages. This is exactly the capture allowlist from
 * capture-routes.js, so a fixture can only pin headers the harness recorded.
 */
export const HEADER_ALLOWLIST = [
  'content-type',
  'cache-control',
  'x-frame-options',
  'x-xss-protection',
  'x-content-type-options',
  'referrer-policy',
  'vary',
] as const

export function headerValue(headers: Headers, name: string): string | undefined {
  const value = headers.get(name)
  return value === null ? undefined : value
}

/**
 * Produce a line-based first-diff report. Byte-level equality is the pass
 * condition; this is only for explaining a failure.
 */
export function firstLineDiff(expected: string, actual: string, context = 3): string {
  const expectedLines = expected.split('\n')
  const actualLines = actual.split('\n')
  let index = 0
  const max = Math.min(expectedLines.length, actualLines.length)
  while (index < max && expectedLines[index] === actualLines[index]) index++

  const from = Math.max(0, index - context)
  const to = Math.min(Math.max(expectedLines.length, actualLines.length), index + context + 1)
  const lines: string[] = [
    `first difference at line ${index + 1} (expected ${expectedLines.length} lines, got ${actualLines.length})`,
  ]
  for (let i = from; i < to; i++) {
    const marker = i === index ? '> ' : '  '
    lines.push(`${marker}${String(i + 1).padStart(5)} exp: ${clip(expectedLines[i])}`)
    if (i !== index) continue
    lines.push(`${marker}${String(i + 1).padStart(5)} got: ${clip(actualLines[i])}`)
  }
  return lines.join('\n')
}

function clip(value: string | undefined): string {
  if (value === undefined) return '<missing line>'
  const visible = value.replace(/\r/g, '\\r')
  return visible.length > 220 ? `${visible.slice(0, 217)}…` : visible
}
