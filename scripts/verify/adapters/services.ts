/**
 * Domain-service adapter for `service-parity.ts`.
 *
 * =============================== CONTRACT ===============================
 * This file is the ONLY place the verify harness imports application code.
 * The new app (Phase 1+) is expected to expose these functions — either by
 * exporting them from a canonical module or by implementing a thin wrapper
 * module and pointing the harness at it.  The returned values MUST reproduce
 * the legacy JSON shapes stored in `legacy/fixtures/services/*.json`
 * (snake_case keys, `"1".."5"` dewanJuri maps, numeric ids, `null` timestamps,
 * `-` pemenang, …).  `service-parity.ts` deep-compares them and normalises
 * BigInt/Date/undefined values via `lib/compare.ts#toJsonSafe`.
 *
 * Required functions (exact names preferred; see alias table below):
 *
 *   listTournaments()                    -> Tournament[]        (all rows)
 *   listKategori()                       -> Kategori[]          (active tournament)
 *   listKategoriSeni()                   -> KategoriSeni[]      (active tournament)
 *   listKelas()                          -> Kelas[]             (active tournament)
 *   listKontingen()                      -> Kontingen[]         (active tournament)
 *   listPertandingan()                   -> Pertandingan[]      (active tournament;
 *                                           PENDING P3: expected symbol is
 *                                           `getPertandinganList`, see below)
 *   getTandingMatchData(id)              -> TandingPayload      (pertandingan.id)
 *   getSeniMatchData(id)                 -> SeniPayload         (pertandingan_seni.id)
 *   getRekapJuara(kelasId)               -> RekapJuara          (active tournament)
 *   getRekapMedali()                     -> RekapMedali         (OPTIONAL; known-error probe)
 *
 * Where they live (first match wins, all repo-relative):
 *   1. `--adapter <path>` / `VERIFY_SERVICES_ADAPTER` (explicit override)
 *   2. `src/domain/repos.ts`
 *   3. `src/domain/repos/index.ts`
 *   4. `src/db/repos.ts`
 *   5. `src/domain/services.ts`
 *   6. `src/domain/services/index.ts`
 *   7. `src/domain/payloads/index.ts`
 *   8. `src/domain/payloads/tanding.ts`
 *   9. `src/domain/payloads/seni.ts`
 *  10. `src/domain/kategori.ts`, `src/domain/pertandingan.ts`,
 *      `src/domain/rekap.ts`, `src/domain/tournament.ts` (as they land)
 *
 * A module may expose the functions directly, via `default`, via
 * `servicesAdapter`, or via an async `createServicesAdapter()` factory.
 *
 * Legacy-style aliases are accepted for convenience (e.g. `getTournamentList`,
 * `getPertandinganData`, `getRekapJuara(kelasId, tournamentId)`); the adapter
 * adapts the known legacy argument shapes below.  Exact interface names are
 * preferred because they take zero arguments and are unambiguous.
 *
 * `listPertandingan` deliberately only accepts the legacy-shaped composer
 * (`getPertandinganList` / `pertandinganList` / `composePertandinganList`) —
 * the raw repo `listPertandingan(filter)` returns rows, not the fixture shape.
 * That composer lands in P3 (`src/domain/jadwal-tanding.ts`); until then the
 * fixture is reported NOT-READY (exit 2), not failed.
 *
 * Optional replay hooks (used by `service-parity --replay-mutations` to
 * reconstruct the post-socket state of match 13):
 *   setTandingRound(matchId, ronde)          -> any   (alias `setScoringRound`)
 *   addTandingScore(matchId, score)          -> any   (alias `addTandingPenilaian`)
 *
 * `loadCleanupContract()` below exposes `src/db/import.ts`'s
 * `LEGACY_CLEANUP` / `expectedCleanCounts()` to `db-parity.ts`; it is the
 * second (and last) import point into `src/`, and never used by app code.
 *
 * "Active tournament" id defaults to 5 (the seeded tournament) and can be
 * overridden with `--tournament-id` / `VERIFY_ACTIVE_TOURNAMENT_ID`.
 *
 * When nothing resolves (other agents still building `src/`), the adapter
 * throws `AdapterNotReadyError`; `service-parity.ts` turns that into a clear
 * "adapter not ready" message and exit code 2 — it never crashes.
 * =======================================================================
 */

import { join } from 'node:path'
import { REPO_ROOT } from '../lib/fixtures'

export interface TandingScoreInput {
  sudut: 'merah' | 'biru'
  nilai: number
  ronde: number
  nomorJuri: number
  /** Optional legacy fields; omit to reproduce a raw `input-skor` entry. */
  indikator?: '+' | '-'
  nilaiString?: number | string
}

export interface ServicesAdapter {
  listTournaments(): Promise<unknown>
  listKategori(): Promise<unknown>
  listKategoriSeni(): Promise<unknown>
  listKelas(): Promise<unknown>
  listKontingen(): Promise<unknown>
  /** PENDING P3 — must be the legacy-shaped `getPertandinganList` composer. */
  listPertandingan(): Promise<unknown>
  getTandingMatchData(id: number): Promise<unknown>
  getSeniMatchData(id: number): Promise<unknown>
  getRekapJuara(kelasId: number): Promise<unknown>
  /** Optional: legacy `RekapService.getRekapMedali` (known-error fixture). */
  getRekapMedali?(): Promise<unknown>
  /** Optional replay hook: set `pertandingan.ronde` (legacy `kontrol-ronde`). */
  setTandingRound?(matchId: number, ronde: number): Promise<unknown>
  /** Optional replay hook: append a `tanding_penilaian` row (legacy `input-skor`). */
  addTandingScore?(matchId: number, score: TandingScoreInput): Promise<unknown>
}

export interface ServiceAdapterHandle {
  adapter: ServicesAdapter
  /** Human-readable provenance, e.g. `src/domain/repos.ts`. */
  source: string
  /** interface function -> module export name actually used. */
  resolved: Record<string, string>
  /** Slots explicitly allowed to be missing; each becomes a per-fixture NOT-READY. */
  unavailable: string[]
  tournamentId: number
}

export class AdapterNotReadyError extends Error {
  override name = 'AdapterNotReadyError'
  readonly missing: string[]
  readonly searched: string[]
  readonly importErrors: string[]

  constructor(missing: string[], searched: string[], importErrors: string[] = []) {
    super(`service adapter not ready: unresolved ${missing.join(', ')}`)
    this.missing = missing
    this.searched = searched
    this.importErrors = importErrors
  }

  /** Multi-line operator-facing explanation used by service-parity.ts. */
  explanation(): string {
    const lines = [
      'service adapter not ready — the new app does not expose the required domain functions yet.',
      '',
      `Unresolved: ${this.missing.join(', ')}`,
      `Searched:   ${this.searched.join(', ')}`,
    ]
    if (this.importErrors.length > 0) {
      lines.push('Import problems:')
      for (const error of this.importErrors) lines.push(`  - ${error}`)
    }
    lines.push(
      '',
      'Fix: export the functions below from one of the searched modules, or pass',
      '`--adapter <file>` / set `VERIFY_SERVICES_ADAPTER=<file>` to a module that does:',
      '',
      '  listTournaments()          listKategori()        listKategoriSeni()',
      '  listKelas()                listKontingen()       listPertandingan()',
      '  getTandingMatchData(id)    getSeniMatchData(id)  getRekapJuara(kelasId)',
      '  getRekapMedali()           (optional)',
      '',
      'The values must match legacy/fixtures/services/*.json after json-safe',
      'normalisation (BigInt/Date/undefined handled by the harness).',
      'See scripts/verify/README.md §Service parity.',
    )
    return lines.join('\n')
  }
}

export class AdapterLoadError extends Error {
  override name = 'AdapterLoadError'
}

const REQUIRED: (keyof ServicesAdapter)[] = [
  'listTournaments',
  'listKategori',
  'listKategoriSeni',
  'listKelas',
  'listKontingen',
  'listPertandingan',
  'getTandingMatchData',
  'getSeniMatchData',
  'getRekapJuara',
]

const OPTIONAL: (keyof ServicesAdapter)[] = [
  'getRekapMedali',
  // Replay hooks: optional so suites still run without them; requested only by
  // `service-parity --replay-mutations`.
  'setTandingRound',
  'addTandingScore',
]

const CANDIDATE_MODULES = [
  'src/domain/repos.ts',
  'src/domain/repos/index.ts',
  'src/db/repos.ts',
  'src/domain/services.ts',
  'src/domain/services/index.ts',
  'src/domain/payloads/index.ts',
  'src/domain/payloads/tanding.ts',
  'src/domain/payloads/seni.ts',
  'src/domain/kategori.ts',
  'src/domain/pertandingan.ts',
  'src/domain/rekap.ts',
  'src/domain/tournament.ts',
  // P3 match-list composer (legacy PertandinganService.getPertandinganList).
  'src/domain/jadwal-tanding.ts',
]

type AnyFn = (...args: unknown[]) => unknown

/** Alias table: legacy service method names accepted for each interface slot. */
const ALIASES: Record<string, string[]> = {
  listTournaments: ['listTournaments', 'tournamentList', 'getTournamentList', 'getTournaments', 'allTournaments'],
  listKategori: ['listKategori', 'getKategoriList', 'kategoriList', 'composeKategoriList', 'getKategoris', 'allKategori'],
  listKategoriSeni: ['listKategoriSeni', 'kategoriSeniList', 'getKategoriSeniList', 'getKategoriSeni', 'allKategoriSeni'],
  listKelas: ['listKelas', 'kelasList', 'getKelasList', 'getKelas', 'allKelas'],
  listKontingen: ['listKontingen', 'kontingenList', 'getKontingenList', 'getKontingen', 'allKontingen'],
  // Deliberately NO raw repo `listPertandingan(filter)` here: it returns rows,
  // not the legacy service shape. The P3 composer is `getPertandinganList`.
  listPertandingan: ['getPertandinganList', 'pertandinganList', 'composePertandinganList'],
  getTandingMatchData: [
    'getTandingMatchData',
    'tandingPayload',
    'getTandingPertandinganData',
    'composeTandingPayload',
    'getPertandinganData',
    'getTandingData',
  ],
  getSeniMatchData: [
    'getSeniMatchData',
    'seniPayload',
    'getSeniPertandinganData',
    'composeSeniPayload',
    'getPertandinganSeniData',
    'getSeniData',
  ],
  getRekapJuara: ['getRekapJuara', 'rekapJuara', 'rekapJuaraKelas', 'hitungRekapJuara', 'getJuara'],
  getRekapMedali: ['getRekapMedali', 'rekapMedali', 'hitungRekapMedali', 'getMedali'],
  setTandingRound: ['setTandingRound', 'setScoringRound'],
  addTandingScore: ['addTandingScore', 'addTandingPenilaian'],
}

/**
 * Adapt call arguments for the resolved export.
 *
 * The preferred contract is zero-argument list functions and id-taking payload
 * functions. Reality (Phase 1 repos) is that list functions still take the
 * active tournament id and `listPertandingan` takes a filter object, so arity
 * is inspected and the documented shapes are supplied:
 *
 *   list* (except tournaments)  fn(tournamentId)                 when arity >= 1
 *   listPertandingan            fn({kelas,nomor_gelanggang}, tid)  when arity >= 2
 *                               fn({ tournamentId })              when arity == 1
 *   getRekapJuara               fn(kelasId, tournamentId)         when arity >= 2
 *   getRekapMedali              fn(tournamentId)                  when arity >= 1
 *   payload getters             fn(id)
 *
 * Functions using default parameters (`fn(tournamentId, database = appDb())`)
 * report the correct arity, so this stays unambiguous. A wrapper module can
 * always be used instead (exact names, zero args).
 */
function adaptArgs(slot: keyof ServicesAdapter, fn: AnyFn, args: unknown[], tournamentId: number): unknown[] {
  switch (slot) {
    case 'listTournaments':
      return []
    case 'listKategori':
    case 'listKategoriSeni':
    case 'listKelas':
    case 'listKontingen':
      return fn.length >= 1 ? [tournamentId] : []
    case 'listPertandingan':
      // The captured fixture used legacy `getPertandinganList({kelas:null,
      // nomor_gelanggang:null}, tournamentId, true)` — `without_data` strips the
      // JSON blob, exactly as capture-services.js did.
      if (fn.length >= 2) return [{ kelas: null, nomor_gelanggang: null }, tournamentId, true]
      if (fn.length === 1) return [{ tournamentId }]
      return []
    case 'getTandingMatchData':
    case 'getSeniMatchData':
      return [args[0]]
    case 'getRekapJuara':
      return fn.length >= 2 ? [args[0], tournamentId] : [args[0]]
    case 'getRekapMedali':
      return fn.length >= 1 ? [tournamentId] : []
    case 'setTandingRound':
      return [args[0], args[1]]
    case 'addTandingScore': {
      const matchId = args[0] as number
      const score = args[1] as TandingScoreInput
      // New-style hook: (matchId, score); repo-style: (input).
      if (fn.length >= 2) return [matchId, score]
      // Repo-style input. Do NOT invent `indikator`/`nilaiString`: the captured
      // socket `input-skor` entry has neither key, and the composer omits them
      // when the columns are NULL.
      const input: Record<string, unknown> = {
        pertandingan_id: matchId,
        juri_no: score.nomorJuri,
        sudut: score.sudut,
        ronde: score.ronde,
        nilai: score.nilai,
      }
      if (score.indikator !== undefined) input.indikator = score.indikator
      if (score.nilaiString !== undefined) input.nilaiString = score.nilaiString
      return [input]
    }
    default:
      return args
  }
}

function isFn(value: unknown): value is AnyFn {
  return typeof value === 'function'
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object') return null
  return value as Record<string, unknown>
}

async function moduleCandidates(mod: Record<string, unknown>): Promise<Record<string, unknown>[]> {
  const candidates: Record<string, unknown>[] = []
  const def = asRecord(mod.default)
  if (def) candidates.push(def)
  const adapter = asRecord(mod.servicesAdapter)
  if (adapter) candidates.push(adapter)
  if (isFn(mod.createServicesAdapter)) {
    try {
      const created = asRecord(await mod.createServicesAdapter())
      if (created) candidates.push(created)
    } catch {
      // A factory that throws is a load problem, not a resolution shortcut.
    }
  }
  candidates.push(mod)
  return candidates
}

interface ResolvedModule {
  source: string
  exports: Record<string, unknown>
  candidates: Record<string, unknown>[]
}

async function tryLoadModule(relativeOrAbsolute: string): Promise<ResolvedModule | { error: string }> {
  const path = relativeOrAbsolute.startsWith('/')
    ? relativeOrAbsolute
    : join(REPO_ROOT, relativeOrAbsolute)
  const file = Bun.file(path)
  if (!(await file.exists())) {
    return { error: `not found: ${relativeOrAbsolute}` }
  }
  try {
    const mod = (await import(path)) as Record<string, unknown>
    return {
      source: relativeOrAbsolute,
      exports: mod,
      candidates: await moduleCandidates(mod),
    }
  } catch (error) {
    return { error: `import failed (${relativeOrAbsolute}): ${(error as Error).message}` }
  }
}

export interface LoadServiceAdapterOptions {
  /** Explicit adapter module (`--adapter`); repo-relative or absolute. */
  adapterPath?: string
  /** Active tournament id passed to legacy-style list functions (default 5). */
  tournamentId?: number
  /**
   * Slots that may legitimately be absent right now (e.g. `listPertandingan`
   * until the P3 composer lands). Missing slots are reported in
   * `handle.unavailable` and turned into per-fixture NOT-READY by callers.
   */
  allowMissing?: (keyof ServicesAdapter)[]
}

/**
 * Resolve the new app's domain functions. Throws `AdapterNotReadyError` when a
 * required function cannot be found anywhere; throws `AdapterLoadError` when
 * an explicitly requested adapter module cannot be loaded at all.
 */
export async function loadServiceAdapter(
  options: LoadServiceAdapterOptions = {},
): Promise<ServiceAdapterHandle> {
  const tournamentId = options.tournamentId ?? 5
  const allowMissing = new Set(stringKeys(options.allowMissing))
  const explicit = options.adapterPath ?? process.env.VERIFY_SERVICES_ADAPTER
  const searched: string[] = []
  const importErrors: string[] = []
  const loadedModules: ResolvedModule[] = []

  if (explicit) {
    const result = await tryLoadModule(explicit)
    if ('error' in result) {
      throw new AdapterLoadError(`cannot load service adapter ${explicit}: ${result.error}`)
    }
    loadedModules.push(result)
    searched.push(explicit)
  } else {
    // Load ALL existing candidate modules: one module may own the list repos
    // (src/db/repos.ts) while another owns the payload composers
    // (src/domain/payloads/index.ts). First module wins per function.
    for (const candidate of CANDIDATE_MODULES) {
      const result = await tryLoadModule(candidate)
      searched.push(candidate)
      if ('error' in result) {
        // "not found" is expected while src/ is being built; import failures
        // are surfaced in the not-ready explanation so they are not silent.
        if (!result.error.startsWith('not found:')) importErrors.push(result.error)
        continue
      }
      loadedModules.push(result)
    }
  }

  if (loadedModules.length === 0) {
    throw new AdapterNotReadyError(REQUIRED, searched, importErrors)
  }

  const moduleCandidates = loadedModules.flatMap((module) => module.candidates)
  const resolved: Record<string, string> = {}
  const missing: string[] = []
  const unavailable: string[] = []
  const adapter = {} as Record<string, (...args: unknown[]) => Promise<unknown>>

  for (const slot of [...REQUIRED, ...OPTIONAL]) {
    let found: { name: string; fn: AnyFn } | null = null
    for (const alias of ALIASES[slot] ?? [slot]) {
      for (const candidate of moduleCandidates) {
        const fn = candidate[alias]
        if (isFn(fn)) {
          found = { name: alias, fn }
          break
        }
      }
      if (found) break
    }
    if (!found) {
      if ((OPTIONAL as string[]).includes(slot)) continue
      if (allowMissing.has(slot)) {
        unavailable.push(slot)
        continue
      }
      missing.push(slot)
      continue
    }
    resolved[slot] = found.name
    const { fn, name } = found
    adapter[slot] = async (...args: unknown[]) => {
      const callArgs = adaptArgs(slot, fn, args, tournamentId)
      return await fn.apply(null, callArgs)
    }
  }

  if (missing.length > 0) {
    throw new AdapterNotReadyError(missing, searched, importErrors)
  }

  return {
    adapter: adapter as unknown as ServicesAdapter,
    source: loadedModules.map((module) => module.source).join(', '),
    resolved,
    unavailable,
    tournamentId,
  }
}

function stringKeys(values: readonly (keyof ServicesAdapter)[] | undefined): string[] {
  return (values ?? []).map((value) => String(value))
}

/* ======================================================================== */
/* Cleanup contract (used by db-parity.ts)                                   */
/* ======================================================================== */

export interface LegacyCleanupContract {
  dropped: { table: string; id: unknown; reason: string }[]
  neutralised: { table: string; id: unknown; column: string; from: unknown; to: unknown }[]
  derivedTables: readonly string[]
  normalisedColumns: Record<string, readonly string[]>
}

export interface CleanupContractHandle {
  contract: LegacyCleanupContract
  expectedCleanCounts(metaCounts: Record<string, number>): Record<string, number>
  /** `src/db/import.ts` when importable, else the documented fallback snapshot. */
  source: string
  fallbackReason?: string
}

/**
 * Snapshot of `LEGACY_CLEANUP` (§9.4/§10.4) used only if importing
 * `src/db/import.ts` is impossible (e.g. another agent mid-edit or APP_KEY
 * unset). Keeping it here means db-parity still works, while the note makes
 * the fallback visible; `db-parity` warns when the snapshot is used.
 */
const FALLBACK_CLEANUP: LegacyCleanupContract = {
  dropped: [
    { table: 'kelas', id: 1, reason: 'tournament_id is NULL (orphan master row)' },
    { table: 'kategori_seni', id: 16, reason: 'tournament_id is NULL (orphan master row)' },
    { table: 'kategori_seni', id: 3, reason: 'dangling tournament_id (tournament 3 was hard-deleted)' },
    { table: 'kontingen', id: 6, reason: 'dangling tournament_id and no surviving references' },
    { table: 'jabatan', id: 1, reason: 'dangling tournament_id (tournament 3 was hard-deleted)' },
    { table: 'pesilat', id: 2, reason: 'tournament_id is NULL (orphan master row)' },
    { table: 'pesilat', id: 3, reason: 'dangling tournament_id (tournament 3 was hard-deleted)' },
    { table: 'officials', id: 1, reason: 'dangling tournament_id (tournament 3 was hard-deleted)' },
    { table: 'pertandingan', id: 11, reason: 'orphan match: no kualifikasi/eliminasi child (jenis NULL)' },
  ],
  neutralised: [{ table: 'kontingen', id: 5, column: 'tournament_id', from: 3, to: null }],
  derivedTables: ['tanding_penilaian', 'seni_penilaian', 'legacy_ref'],
  normalisedColumns: {
    pertandingan: ['status', 'pemenang', 'alasan_kemenangan'],
    pertandingan_seni: ['status', 'diskualifikasi', 'is_initialised'],
    tournament: ['is_active', 'jadwal_generated', 'jadwal_seni_generated'],
    kategori_seni: ['jenis'],
    undian: ['type', 'is_locked'],
  },
}

function fallbackExpectedCleanCounts(metaCounts: Record<string, number>): Record<string, number> {
  const expected = { ...metaCounts }
  for (const row of FALLBACK_CLEANUP.dropped) expected[row.table] = (expected[row.table] ?? 0) - 1
  delete expected.adonis_schema
  delete expected.users
  return expected
}

/**
 * Load the importer's cleanup contract. The import is attempted with a dummy
 * APP_KEY when the environment has none (config.ts requires one at import
 * time); the previous value is restored immediately afterwards.
 */
export async function loadCleanupContract(): Promise<CleanupContractHandle> {
  const previousAppKey = process.env.APP_KEY
  if (!previousAppKey) process.env.APP_KEY = 'verify-db-parity'
  try {
    const mod = (await import(join(REPO_ROOT, 'src/db/import.ts'))) as {
      LEGACY_CLEANUP?: LegacyCleanupContract
      expectedCleanCounts?: (counts: Record<string, number>) => Record<string, number>
    }
    if (
      mod.LEGACY_CLEANUP &&
      Array.isArray(mod.LEGACY_CLEANUP.dropped) &&
      Array.isArray(mod.LEGACY_CLEANUP.neutralised) &&
      typeof mod.expectedCleanCounts === 'function'
    ) {
      return {
        contract: mod.LEGACY_CLEANUP,
        expectedCleanCounts: mod.expectedCleanCounts,
        source: 'src/db/import.ts',
      }
    }
    throw new Error('LEGACY_CLEANUP/expectedCleanCounts not exported')
  } catch (error) {
    return {
      contract: FALLBACK_CLEANUP,
      expectedCleanCounts: fallbackExpectedCleanCounts,
      source: 'scripts/verify/adapters/services.ts#FALLBACK_CLEANUP',
      fallbackReason: (error as Error).message,
    }
  } finally {
    if (previousAppKey === undefined) delete process.env.APP_KEY
    else process.env.APP_KEY = previousAppKey
  }
}
