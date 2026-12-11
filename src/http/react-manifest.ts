/**
 * React route ownership manifest (full-cutover version).
 *
 * One file owns the answer to "which legacy page URLs does the SPA serve
 * instead of the server route table?". `REACT_PAGES` is a comma-separated list of
 * area keys, so a cutover is a per-area kill switch:
 *
 *   REACT_PAGES=tournament   -> the tournament area's page URLs serve the SPA
 *   REACT_PAGES=all          -> every page pattern below serves the SPA
 *   REACT_PAGES=             -> nothing is owned (legacy serves everything)
 *
 * Patterns support `:param` segments and a trailing `*` wildcard. Only known
 * page patterns are owned: server-only GETs such as `/file/download`,
 * `/pertandingan/cetak-jadwal*` and `/pertandingan/export-pdf` must never match,
 * even in `all` mode.
 *
 * Parsing is deliberately small and pure so it can be unit-tested without a
 * request, a server or a build: unknown keys are ignored, whitespace is
 * tolerated, keys are case-sensitive (they are code-level area names, not
 * URLs), and duplicates collapse to one.
 */

/**
 * Area key -> legacy page patterns that area's React implementation owns.
 *
 * Keep this table the single source of truth the server and the cutover docs
 * refer to. Add an area here *and* implement its SPA routes before enabling it.
 */
export const REACT_AREA_PATHS: Readonly<Record<string, readonly string[]>> = {
  home: ['/'],
  tournament: ['/tournament', '/tournament/create', '/tournament/edit/:id'],
  kategori: ['/kategori', '/kategori-seni/create', '/kategori-seni/edit/:id'],
  peserta: [
    '/peserta/tanding',
    '/peserta/seni',
    '/peserta/official',
    '/peserta/create/:type',
    '/peserta/edit/:type/:id',
    '/peserta/create-group/:type',
    '/peserta/create-group-seni',
  ],
  undian: ['/undian/tanding', '/undian/seni', '/undian/bagan'],
  jadwal: [
    '/pertandingan/jadwal/tanding',
    '/pertandingan/jadwal/seni',
    '/pertandingan/lihat-jadwal/pool/:nomorPool',
  ],
  rekap: [
    '/pertandingan/rekap-juara',
    '/pertandingan/rekap-medali',
    '/pertandingan/rekap-medali-seni',
  ],
  live: [
    '/tanding/gelanggang/:nomor',
    '/tanding/gelanggang/:nomor/:halaman',
    '/seni/pool/:nomor',
    '/seni/pool/:nomor/:halaman',
    '/seni/jadwal',
  ],
}

/** Known area keys (stable order from the table above). `all` is implicit. */
export const REACT_AREA_KEYS: readonly string[] = Object.keys(REACT_AREA_PATHS)

const ALL_PATTERNS: readonly string[] = Object.values(REACT_AREA_PATHS).flat()

/** Strip the trailing slash except for the root path. */
function normalisePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
}

/**
 * Parse `REACT_PAGES` into a de-duplicated list of known area keys.
 *
 * An **unset** flag (`undefined`) means every page is React-owned, so the
 * production default after the full cutover is `['all']`. An explicit empty or
 * blank string stays `[]` (the kill switch used by tests/dev). Unknown keys are
 * ignored. Whitespace around keys is trimmed; blank entries from
 * trailing/repeated commas are skipped.
 */
export function parseReactPages(raw: string | undefined): string[] {
  if (raw === undefined) return ['all']
  if (!raw.trim()) return []

  const keys: string[] = []
  const seen = new Set<string>()

  for (const part of raw.split(',')) {
    const key = part.trim()
    if (!key || seen.has(key)) continue
    if (key !== 'all' && !Object.hasOwn(REACT_AREA_PATHS, key)) continue
    seen.add(key)
    keys.push(key)
  }

  return keys
}

/**
 * Expand area keys (and explicit `/patterns`) into the owned pattern list.
 * Unknown keys contribute nothing, so a stale flag can never take over an
 * arbitrary URL.
 */
export function reactOwnedPatterns(entries: readonly string[]): string[] {
  const patterns: string[] = []
  const seen = new Set<string>()

  for (const entry of entries) {
    const value = entry.trim()
    if (!value) continue

    if (value.startsWith('/')) {
      if (!seen.has(value)) {
        seen.add(value)
        patterns.push(value)
      }
      continue
    }

    if (value === 'all') {
      for (const pattern of ALL_PATTERNS) {
        if (!seen.has(pattern)) {
          seen.add(pattern)
          patterns.push(pattern)
        }
      }
      continue
    }

    const area = REACT_AREA_PATHS[value]
    if (!area) continue
    for (const pattern of area) {
      if (!seen.has(pattern)) {
        seen.add(pattern)
        patterns.push(pattern)
      }
    }
  }

  return patterns
}

/** Does a single pattern match the pathname? */
export function patternMatches(pathname: string, pattern: string): boolean {
  const path = normalisePath(pathname)
  const expected = normalisePath(pattern)

  if (expected === '/') return path === '/'

  const want = expected.split('/')
  const have = path.split('/')
  if (want.length !== have.length) return false

  for (let i = 0; i < want.length; i += 1) {
    const segment = want[i]!
    if (segment.startsWith(':')) continue
    if (segment === '*') return true
    if (segment !== have[i]) return false
  }

  return true
}

/**
 * Is `pathname` served by the React SPA for the given area keys / patterns?
 *
 * Defaults to `process.env.REACT_PAGES` so `serveWebApp(request)` honours the
 * flag without extra wiring; tests/ops can pass an explicit list. When the
 * environment variable is unset, every page pattern is owned; an explicit
 * empty list disables ownership.
 */
export function isReactOwnedPath(
  pathname: string,
  raw: string | readonly string[] | undefined = process.env.REACT_PAGES,
): boolean {
  const entries = typeof raw === 'string' ? parseReactPages(raw) : (raw ?? ['all'])
  const patterns = reactOwnedPatterns(entries)
  if (patterns.length === 0) return false
  return patterns.some((pattern) => patternMatches(pathname, pattern))
}
