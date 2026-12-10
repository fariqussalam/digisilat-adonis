/**
 * `http-parity --all` sweep planner.
 *
 * Expands the frozen GET route table (`src/routes/manifest.ts`) into concrete,
 * read-only URLs. The parameter table is deliberately explicit and documented:
 * ids refer to seeded rows (tournament 5, kelas 3, kategori_seni 5, pesilat 5,
 * pertandingan 13, nomor_gelanggang/pool 1) so a sweep is deterministic.
 *
 * Two classes of GET routes are NOT fetched by default:
 *
 *  1. GET-side-effect routes (the 10 legacy endpoints documented in audit 01
 *     §13.5, e.g. `/undian/lock`, reset-*, generate-jadwal, delete-*). Fetching
 *     them would mutate BOTH databases and corrupt subsequent parity runs. They
 *     are reported as SKIP with the reason; `--include-mutating` opts in
 *     (destructive — use throwaway DBs only).
 *  2. `/file/download` — deliberately not reproduced in the rewrite (arbitrary
 *     file read, REWRITE_PLAN §6 deviation). Reported as a documented SKIP.
 *
 * Everything else (including routes that 500 on legacy) is fetched from both
 * servers and compared; the runner falls back to status-only comparison when
 * the legacy response is not 200.
 */

export interface SweepVariant {
  /** Values for `:param` segments. */
  params?: Record<string, string>
  /** Query string values. */
  query?: Record<string, string>
}

export interface SweepTarget {
  manifestPath: string
  /** Concrete path + query string, e.g. `/peserta/create/tanding?x=1`. */
  url: string
  handler?: string
  source?: string
}

export interface SweepSkip {
  manifestPath: string
  handler?: string
  reason: string
}

export interface SweepPlan {
  targets: SweepTarget[]
  skipped: SweepSkip[]
}

export interface ManifestRouteLike {
  method: 'GET' | 'POST'
  path: string
  handler?: string
  source?: string
}

const HALAMAN = ['dewan', 'display', 'juri', 'timer'] as const

/**
 * Seed-aware variants per manifest path. Paths not listed use one variant with
 * no params/query. Keep this table in sync with the seed DB
 * (`fixtures/legacy/db/seed.json`) and document changes in the README.
 */
const VARIANTS: Record<string, SweepVariant[]> = {
  '/tournament/edit/:id': [{ params: { id: '5' } }],
  '/kategori-seni/edit/:id': [{ params: { id: '5' } }],
  '/peserta/create/:type': [
    { params: { type: 'tanding' } },
    { params: { type: 'seni' } },
    { params: { type: 'official' } },
  ],
  '/peserta/edit/:type/:id': [
    { params: { type: 'tanding', id: '5' } },
    { params: { type: 'seni', id: '5' } },
    { params: { type: 'official', id: '1' } },
  ],
  '/peserta/create-group/:type': [
    { params: { type: 'tanding' } },
    { params: { type: 'seni' } },
  ],
  '/undian/tanding': [{ query: { kelas: '3' } }],
  '/undian/seni': [{ query: { kategori: '5' } }],
  '/pertandingan/bracket-info': [{ query: { kelas: '3' } }],
  '/pertandingan/get-nilai': [{ query: { pertandingan_id: '13' } }],
  '/pertandingan/cetak-jadwal/pool/:nomor_pool': [
    { params: { nomor_pool: '1' }, query: { kategori: '5' } },
  ],
  '/pertandingan/lihat-jadwal/pool/:nomor_pool': [{ params: { nomor_pool: '1' } }],
  '/pertandingan/cetak-jadwal/all-pool': [{ query: { kategori: '5' } }],
  '/pertandingan/cetak-jadwal-gelanggang': [
    { query: { kelas: 'all', nomor_gelanggang: '1' } },
  ],
  '/tanding/gelanggang/:nomor_gelanggang': [{ params: { nomor_gelanggang: '1' } }],
  '/tanding/gelanggang/:nomor_gelanggang/:halaman': HALAMAN.map((halaman) => ({
    params: { nomor_gelanggang: '1', halaman },
  })),
  '/seni/pool/:nomor_pool': [{ params: { nomor_pool: '1' } }],
  '/seni/pool/:nomor_pool/:halaman': HALAMAN.map((halaman) => ({
    params: { nomor_pool: '1', halaman },
  })),
}

/** GET routes that mutate state (audit 01 §13.5) — excluded from a read-only sweep. */
export const MUTATING_GET_ROUTES: ReadonlySet<string> = new Set([
  '/tournament/seed/:id',
  '/tournament/delete-data',
  '/kategori-seni/delete/:id',
  '/kategori-seni/manual-update',
  '/undian/lock',
  '/pertandingan/generate-jadwal',
  '/pertandingan/jadwal/reset-gelanggang',
  '/pertandingan/generate-jadwal-seni',
  '/pertandingan/jadwal/reset-pool',
  '/pertandingan/jadwal/reset-penampil',
])

/** Documented deviations: never fetched, reported as SKIP. */
export const DEVIATION_ROUTES: Readonly<Record<string, string>> = {
  '/file/download':
    'documented deviation (REWRITE_PLAN §6): arbitrary file read/SSRF removed; legacy returned an empty 200 without ?filename, the rewrite hardens it',
}

function matchesFilter(path: string, filters: readonly string[]): boolean {
  if (filters.length === 0) return true
  return filters.some((filter) => {
    if (filter.endsWith('*')) return path.startsWith(filter.slice(0, -1))
    if (filter.endsWith('/')) return path.startsWith(filter)
    return path === filter || path.startsWith(`${filter}/`)
  })
}

function concreteUrl(manifestPath: string, variant: SweepVariant): string {
  let url = manifestPath
  for (const [name, value] of Object.entries(variant.params ?? {})) {
    url = url.replaceAll(`:${name}`, encodeURIComponent(value))
  }
  if (/:[\w-]+/.test(url)) throw new Error(`unresolved path param in ${manifestPath} → ${url}`)
  const query = new URLSearchParams(variant.query ?? {})
  const search = query.toString()
  return search ? `${url}?${search}` : url
}

export function buildSweepPlan(
  routes: readonly ManifestRouteLike[],
  options: { includeMutating?: boolean; filters?: readonly string[] } = {},
): SweepPlan {
  const filters = options.filters ?? []
  const targets: SweepTarget[] = []
  const skipped: SweepSkip[] = []
  const seen = new Set<string>()

  for (const route of routes) {
    if (route.method !== 'GET') continue
    if (!matchesFilter(route.path, filters)) continue

    const deviation = DEVIATION_ROUTES[route.path]
    if (deviation) {
      skipped.push({ manifestPath: route.path, handler: route.handler, reason: deviation })
      continue
    }

    if (MUTATING_GET_ROUTES.has(route.path) && !options.includeMutating) {
      skipped.push({
        manifestPath: route.path,
        handler: route.handler,
        reason:
          'GET-side-effect route excluded from the read-only sweep (would mutate both DBs); pass --include-mutating on throwaway databases to include it',
      })
      continue
    }

    const variants = VARIANTS[route.path] ?? [{}]
    for (const variant of variants) {
      const url = concreteUrl(route.path, variant)
      if (seen.has(url)) continue
      seen.add(url)
      targets.push({
        manifestPath: route.path,
        url,
        handler: route.handler,
        source: route.source,
      })
    }
  }

  return { targets, skipped }
}
