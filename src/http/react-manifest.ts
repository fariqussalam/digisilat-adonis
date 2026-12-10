/**
 * React route ownership manifest (Phase 2 cutover).
 *
 * One file owns the answer to "which legacy URLs does the SPA serve instead of
 * the frozen Elysia/Edge pipeline?". `REACT_PAGES` is a comma-separated list of
 * area keys (not paths), so a cutover is a per-area kill switch:
 *
 *   REACT_PAGES=tournament   -> GET /tournament serves web/dist/index.html
 *   REACT_PAGES=            -> nothing is owned (legacy serves everything)
 *
 * Only *exact* paths are owned. `/tournament/create`, `/tournament/edit/5` and
 * the POST `/tournament/save` stay legacy until their own area keys exist:
 * intercepting a prefix would break forms that share the same prefix.
 *
 * Parsing is deliberately small and pure so it can be unit-tested without a
 * request, a server or a build: unknown keys are ignored, whitespace is
 * tolerated, keys are case-sensitive (they are code-level area names, not
 * URLs), and duplicates collapse to one.
 */

/**
 * Area key -> exact legacy paths that area's React implementation owns.
 *
 * Keep this table tiny: it is the single source of truth the server and the
 * cutover docs refer to. Add an area here *and* implement its SPA routes before
 * enabling the key.
 */
export const REACT_AREA_PATHS: Readonly<Record<string, readonly string[]>> = {
  tournament: ['/tournament'],
}

/** Known area keys (stable order from the table above). */
export const REACT_AREA_KEYS: readonly string[] = Object.keys(REACT_AREA_PATHS)

/**
 * Parse `REACT_PAGES` into a de-duplicated list of known area keys.
 *
 * `''`, `'   '` and unknown keys all yield `[]`. Whitespace around keys is
 * trimmed; blank entries from trailing/repeated commas are skipped.
 */
export function parseReactPages(raw: string | undefined): string[] {
  if (!raw) return []

  const keys: string[] = []
  const seen = new Set<string>()

  for (const part of raw.split(',')) {
    const key = part.trim()
    if (!key || seen.has(key)) continue
    if (!Object.hasOwn(REACT_AREA_PATHS, key)) continue
    seen.add(key)
    keys.push(key)
  }

  return keys
}

/**
 * Expand area keys into the exact path set they own. Unknown keys contribute
 * nothing (so a stale flag can never take over an arbitrary URL), and entries
 * are trimmed for symmetry with `parseReactPages`.
 */
export function reactOwnedPaths(pages: readonly string[]): Set<string> {
  const owned = new Set<string>()

  for (const page of pages) {
    const paths = REACT_AREA_PATHS[page.trim()]
    if (!paths) continue
    for (const path of paths) owned.add(path)
  }

  return owned
}

/**
 * Is `pathname` served by the React SPA?
 *
 * Defaults to `process.env.REACT_PAGES` so `serveWebApp(request)` (the
 * production call site) honours the flag without extra wiring; tests/ops can
 * pass an explicit value. Matching is exact and case-sensitive, so
 * `/tournament/`, `/tournament/create` and `/Tournament` are all legacy.
 */
export function isReactOwnedPath(
  pathname: string,
  raw: string | undefined = process.env.REACT_PAGES,
): boolean {
  const owned = reactOwnedPaths(parseReactPages(raw))
  if (owned.size === 0) return false
  return owned.has(pathname)
}
