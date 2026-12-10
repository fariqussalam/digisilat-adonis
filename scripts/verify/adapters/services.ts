/**
 * Domain-service adapter for `service-parity.ts`.
 *
 * =============================== CONTRACT ===============================
 * This file is the ONLY place the verify harness imports application code.
 * The new app (Phase 1+) is expected to expose these functions — either by
 * exporting them from a canonical module or by implementing a thin wrapper
 * module and pointing the harness at it.  The returned values MUST reproduce
 * the legacy JSON shapes stored in `fixtures/legacy/services/*.json`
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
 *   listPertandingan()                   -> Pertandingan[]      (active tournament)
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

export interface ServicesAdapter {
  listTournaments(): Promise<unknown>
  listKategori(): Promise<unknown>
  listKategoriSeni(): Promise<unknown>
  listKelas(): Promise<unknown>
  listKontingen(): Promise<unknown>
  listPertandingan(): Promise<unknown>
  getTandingMatchData(id: number): Promise<unknown>
  getSeniMatchData(id: number): Promise<unknown>
  getRekapJuara(kelasId: number): Promise<unknown>
  /** Optional: legacy `RekapService.getRekapMedali` (known-error fixture). */
  getRekapMedali?(): Promise<unknown>
}

export interface ServiceAdapterHandle {
  adapter: ServicesAdapter
  /** Human-readable provenance, e.g. `src/domain/repos.ts`. */
  source: string
  /** interface function -> module export name actually used. */
  resolved: Record<string, string>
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
      'The values must match fixtures/legacy/services/*.json after json-safe',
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

const OPTIONAL: (keyof ServicesAdapter)[] = ['getRekapMedali']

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
]

type AnyFn = (...args: unknown[]) => unknown

/** Alias table: legacy service method names accepted for each interface slot. */
const ALIASES: Record<string, string[]> = {
  listTournaments: ['listTournaments', 'tournamentList', 'getTournamentList', 'getTournaments', 'allTournaments'],
  listKategori: ['listKategori', 'getKategoriList', 'kategoriList', 'composeKategoriList', 'getKategoris', 'allKategori'],
  listKategoriSeni: ['listKategoriSeni', 'kategoriSeniList', 'getKategoriSeniList', 'getKategoriSeni', 'allKategoriSeni'],
  listKelas: ['listKelas', 'kelasList', 'getKelasList', 'getKelas', 'allKelas'],
  listKontingen: ['listKontingen', 'kontingenList', 'getKontingenList', 'getKontingen', 'allKontingen'],
  listPertandingan: ['listPertandingan', 'pertandinganList', 'composePertandinganList', 'getPertandinganList', 'getPertandingans', 'allPertandingan'],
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
      if (fn.length >= 2) return [{ kelas: null, nomor_gelanggang: null }, tournamentId]
      if (fn.length === 1) return [{ tournamentId }]
      return []
    case 'getTandingMatchData':
    case 'getSeniMatchData':
      return [args[0]]
    case 'getRekapJuara':
      return fn.length >= 2 ? [args[0], tournamentId] : [args[0]]
    case 'getRekapMedali':
      return fn.length >= 1 ? [tournamentId] : []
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
    tournamentId,
  }
}
