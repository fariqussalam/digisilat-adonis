/**
 * `http-parity --all` sweep planner.
 *
 * Expands the frozen GET route table (`src/routes/manifest.ts`) into concrete,
 * read-only URLs.
 *
 * PARAMETER IDS ARE DERIVED FROM THE GOLDEN SEED, NEVER HARDCODED.
 * `deriveSweepIds()` reads `legacy/fixtures/db/seed.json`, removes the rows the
 * P1 importer documents as dropped (`LEGACY_CLEANUP`, passed in by the runner),
 * and picks the lowest surviving id per table for the active tournament:
 *
 *   tournament  = seeded active row           (seed: 5)
 *   kelas       = lowest surviving t5 row     (seed: 3)
 *   kategori_seni = lowest t5 category with a
 *                 match in the swept pool      (seed: 5)
 *   pesilat     = lowest surviving t5 row     (seed: 5)
 *   pesilat_seni= lowest surviving t5 row     (seed: 2)
 *   officials   = lowest surviving t5 row     (seed: 3 — officials#1 is an
 *                 intentionally dropped dangling row, so it must not be used)
 *   pertandingan= lowest surviving t5 row     (seed: 12)
 *   undian      = lowest surviving t5 row     (seed: 1)
 *   nomor_pool / nomor_gelanggang = smallest positive value in the seed (1)
 *
 * If a table has no surviving row the sweep fails with a setup error naming it.
 *
 * Two classes of GET routes are NOT fetched by default:
 *
 *  1. GET-side-effect routes (audit 01 §13.5): fetching them would mutate BOTH
 *     databases. Reported as SKIP; `--include-mutating` opts in.
 *  2. `/file/download` — documented §6 deviation (arbitrary file read removed).
 *
 * Accepted deviations (must not be failures) are declared in
 * `ACCEPTED_DEVIATIONS`; currently the seni `printed_url` fix (audit 01 §14.7):
 * legacy never passed `current_url`, so seni dewan/display rendered
 * `printed_url="?for_printed=1"` and PDF export was broken. The rewrite passes
 * the full path+query; that input value is masked and the check is reported as
 * `accepted-deviation: seni-current-url`.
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

/** Seed-derived ids used by the parametrised sweep routes. */
export interface SweepSeedIds {
  tournamentId: number
  kelasId: number
  kategoriSeniId: number
  pesilatId: number
  pesilatSeniId: number
  officialsId: number
  pertandinganId: number
  undianId: number
  nomorGelanggang: number
  nomorPool: number
}

type SeedRow = Record<string, unknown>
export type SeedTables = Record<string, SeedRow[]>

const HALAMAN = ['dewan', 'display', 'juri', 'timer'] as const

function numeric(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function survivingRows(seed: SeedTables, table: string, dropped: ReadonlySet<string>): SeedRow[] {
  return (seed[table] ?? []).filter((row) => {
    const id = numeric(row.id)
    return id !== undefined && !dropped.has(`${table}#${id}`)
  })
}

function lowestId(rows: readonly SeedRow[]): number | undefined {
  const ids = rows
    .map((row) => numeric(row.id))
    .filter((id): id is number => id !== undefined)
    .sort((a, b) => a - b)
  return ids[0]
}

function requireLowest(
  seed: SeedTables,
  table: string,
  dropped: ReadonlySet<string>,
  predicate?: (row: SeedRow) => boolean,
): number {
  const rows = survivingRows(seed, table, dropped)
  const chosen = predicate ? rows.filter(predicate) : rows
  const id = lowestId(chosen.length > 0 ? chosen : rows)
  if (id === undefined) {
    throw new Error(`sweep ids: no surviving seeded row in "${table}" (after documented cleanup)`)
  }
  return id
}

/**
 * Derive every ID the parametrised routes need from the golden seed.
 * `dropped` holds `${table}#${id}` keys from the importer cleanup contract.
 */
export function deriveSweepIds(seed: SeedTables, dropped: ReadonlySet<string> = new Set()): SweepSeedIds {
  const tournaments = survivingRows(seed, 'tournament', dropped)
  const active = tournaments.find((row) => numeric(row.is_active) === 1) ?? tournaments[0]
  const tournamentId = numeric(active?.id)
  if (tournamentId === undefined) {
    throw new Error('sweep ids: no surviving seeded tournament row')
  }
  const inTournament = (row: SeedRow): boolean => numeric(row.tournament_id) === tournamentId

  const pertandinganSeni = survivingRows(seed, 'pertandingan_seni', dropped).filter(inTournament)
  const poolNumbers = pertandinganSeni
    .map((row) => numeric(row.nomor_pool))
    .filter((value): value is number => value !== undefined && value > 0)
  const nomorPool = poolNumbers.length > 0 ? Math.min(...poolNumbers) : 1

  const poolKategori = new Set(
    pertandinganSeni
      .filter((row) => numeric(row.nomor_pool) === nomorPool)
      .map((row) => numeric(row.kategori_id))
      .filter((value): value is number => value !== undefined),
  )

  const kategoriSeniId =
    lowestId(
      survivingRows(seed, 'kategori_seni', dropped).filter(
        (row) => inTournament(row) && poolKategori.has(numeric(row.id) ?? -1),
      ),
    ) ??
    requireLowest(seed, 'kategori_seni', dropped, inTournament)

  const pertandingan = survivingRows(seed, 'pertandingan', dropped).filter(inTournament)
  const gelanggangNumbers = pertandingan
    .map((row) => numeric(row.nomor_gelanggang))
    .filter((value): value is number => value !== undefined && value > 0)
  const nomorGelanggang = gelanggangNumbers.length > 0 ? Math.min(...gelanggangNumbers) : 1

  return {
    tournamentId,
    kelasId: requireLowest(seed, 'kelas', dropped, inTournament),
    kategoriSeniId,
    pesilatId: requireLowest(seed, 'pesilat', dropped, inTournament),
    pesilatSeniId: requireLowest(seed, 'pesilat_seni', dropped, inTournament),
    officialsId: requireLowest(seed, 'officials', dropped, inTournament),
    pertandinganId: lowestId(pertandingan) ?? requireLowest(seed, 'pertandingan', dropped, inTournament),
    undianId: requireLowest(seed, 'undian', dropped, inTournament),
    nomorGelanggang,
    nomorPool,
  }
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

/**
 * Status deviations: routes where the plan explicitly allows a different
 * candidate status. Compared status-only and reported as a documented pass.
 */
export const STATUS_DEVIATIONS: Readonly<
  Record<string, { legacyStatus: number; candidateStatus: number; reason: string }>
> = {
  '/pertandingan/rekap-medali-seni': {
    legacyStatus: 500,
    candidateStatus: 501,
    reason:
      'documented deviation REWRITE_PLAN §6.6: legacy 500 (missing view) may be a documented 501 until the additive seni medal recap lands',
  },
}

/** Documented deviations: never fetched, reported as SKIP. */
export const DEVIATION_ROUTES: Readonly<Record<string, string>> = {
  '/file/download':
    'documented deviation (REWRITE_PLAN §6): arbitrary file read/SSRF removed; legacy returned an empty 200 without ?filename, the rewrite hardens it',
}

export interface AcceptedDeviation {
  id: string
  reason: string
  /** Manifest path this applies to. */
  pathPattern: RegExp
  /** Mask the accepted difference on BOTH normalised HTML bodies. */
  mask: (html: string) => string
}

/**
 * Accepted, documented page deviations (checked as passes, flagged in the
 * report). Keep this list tiny and cite the plan/audit rationale.
 */
export const ACCEPTED_DEVIATIONS: readonly AcceptedDeviation[] = [
  {
    id: 'seni-current-url',
    pathPattern: /^\/seni\/pool\/\d+\/(?:dewan|display)$/,
    reason:
      'audit 01 §14.7: legacy SeniController.halaman never passed current_url, so seni dewan/display rendered printed_url="?for_printed=1" and PDF export was broken; the rewrite passes the full path+query. printed_url value is masked.',
    mask: (html) => html.replace(/(name="printed_url"\s+value=")[^"]*"/g, '$1__PRINTED_URL__"'),
  },
]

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

/** Seed-aware variants for the parametrised routes. */
function variantsFor(path: string, ids: SweepSeedIds): SweepVariant[] {
  const id = (value: number): string => String(value)
  switch (path) {
    case '/tournament/edit/:id':
      return [{ params: { id: id(ids.tournamentId) } }]
    case '/kategori-seni/edit/:id':
      return [{ params: { id: id(ids.kategoriSeniId) } }]
    case '/peserta/create/:type':
      return [
        { params: { type: 'tanding' } },
        { params: { type: 'seni' } },
        { params: { type: 'official' } },
      ]
    case '/peserta/edit/:type/:id':
      return [
        { params: { type: 'tanding', id: id(ids.pesilatId) } },
        { params: { type: 'seni', id: id(ids.pesilatSeniId) } },
        { params: { type: 'official', id: id(ids.officialsId) } },
      ]
    case '/peserta/create-group/:type':
      return [{ params: { type: 'tanding' } }, { params: { type: 'seni' } }]
    case '/undian/tanding':
      return [{ query: { kelas: id(ids.kelasId) } }]
    case '/undian/seni':
      return [{ query: { kategori: id(ids.kategoriSeniId) } }]
    case '/pertandingan/bracket-info':
      return [{ query: { kelas: id(ids.kelasId) } }]
    case '/pertandingan/get-nilai':
      return [{ query: { pertandingan_id: id(ids.pertandinganId) } }]
    case '/pertandingan/cetak-jadwal/pool/:nomor_pool':
      return [{ params: { nomor_pool: id(ids.nomorPool) }, query: { kategori: id(ids.kategoriSeniId) } }]
    case '/pertandingan/lihat-jadwal/pool/:nomor_pool':
      return [{ params: { nomor_pool: id(ids.nomorPool) } }]
    case '/pertandingan/cetak-jadwal/all-pool':
      return [{ query: { kategori: id(ids.kategoriSeniId) } }]
    case '/pertandingan/cetak-jadwal-gelanggang':
      return [{ query: { kelas: 'all', nomor_gelanggang: id(ids.nomorGelanggang) } }]
    case '/tanding/gelanggang/:nomor_gelanggang':
      return [{ params: { nomor_gelanggang: id(ids.nomorGelanggang) } }]
    case '/tanding/gelanggang/:nomor_gelanggang/:halaman':
      return HALAMAN.map((halaman) => ({
        params: { nomor_gelanggang: id(ids.nomorGelanggang), halaman },
      }))
    case '/seni/pool/:nomor_pool':
      return [{ params: { nomor_pool: id(ids.nomorPool) } }]
    case '/seni/pool/:nomor_pool/:halaman':
      return HALAMAN.map((halaman) => ({ params: { nomor_pool: id(ids.nomorPool), halaman } }))
    default:
      return [{}]
  }
}

export function buildSweepPlan(
  routes: readonly ManifestRouteLike[],
  options: {
    ids: SweepSeedIds
    includeMutating?: boolean
    filters?: readonly string[]
  },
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

    for (const variant of variantsFor(route.path, options.ids)) {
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
