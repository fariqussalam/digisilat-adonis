/**
 * Tanding live engine (P4) — the scoring / match-lifecycle / winner-announcement
 * port of `legacy/app/Services/TandingService.js` and
 * `legacy/app/Controllers/Http/TandingController.js`.
 *
 * The frozen consumers are:
 *  - the Socket.IO event surface (`src/realtime/handlers.ts` → the
 *    {@link registerTandingRealtime} seam, audit 05 §2/§3/§9),
 *  - the four live screens + operator page (`tanding/{dewan,display,juri,timer}`
 *    and `tanding/admin`, audit 05 §6, audit 03 §7),
 *  - the winner announcement endpoints and the gelanggang lifecycle
 *    (`docs/audit/01-http-routes.md` §10.8/§13).
 *
 * ## Scoring model (audit 03 §4.3 — preserve)
 *
 * A judge's entry is exactly the legacy `DigiSilat.Nilai` object
 * `{sudut, ronde, indikator, nilai, nilaiString?}` where
 * `sudut ∈ {merah,biru}`, `ronde ∈ 1..3`, `indikator ∈ {+,-}` (stored but never
 * interpreted by the server), `nilai` is the signed point value (penalties are
 * negative) and `nilaiString` is the number|string the juri page printed
 * (`3` for a plain point, `"1+3"` for a combo, omitted for the real socket
 * capture quirk). The official match score is not derived here: legacy stored
 * the operator-entered `skor_merah`/`skor_biru` (audit 03 §4.4) and so do we.
 *
 * ## Persistence (fix: audit 03 §8.3.11 / audit 05 §7.2)
 *
 * Legacy rewrote the whole `pertandingan.data_pertandingan` JSON column on every
 * score event, so two judges inside one event-loop slice lost each other's
 * points. The rewrite stores each entry as a row in `tanding_penilaian`
 * (insert-only, `posisi` = insertion order) and rebuilds the frozen
 * `data-pertandingan` document on read with
 * `src/domain/payloads/tanding.ts`. Every mutating path is transactional and the
 * realtime layer broadcasts only after the transaction commits, so broadcasts
 * are monotonic per match.
 *
 * `pertandingan.updated_at` is touched on every score/round write because legacy
 * `save()` did, and the dewan page prints it (`.js-current-date`); the payload's
 * `updated_at` is part of the socket fixture contract.
 *
 * ## Preserved vs fixed (audit references)
 *
 * Preserved:
 *  - `hapus-skor` removes the **last** matching `(juri, ronde, sudut)` entry and
 *    returns no payload (⇒ no broadcast) when nothing matches — legacy
 *    `findLastIndex` semantics (§4.4).
 *  - `kontrol-ronde` clamps to `1..3`, persists the scoring round (independent of
 *    the bracket round, §1.2) and returns a bare number (§4.4).
 *  - `mulaiPertandingan` resets the other `BERJALAN` match of the arena to
 *    `BELUM_DIMULAI` only when no explicit status is posted; "Hentikan" posts
 *    `status=BELUM_DIMULAI` and only affects that match (§4.2).
 *  - `pengumumanPemenang` responds `{success:true}`, stores the posted reason
 *    verbatim as the label and lower-cases it only for the `menang angka`
 *    comparison (§4.5).
 *  - `pengumumanPemenangBaru` keeps the legacy split of `skor_*`: real points
 *    for `menang angka`, a `1/0 | 0/1` win flag for every other reason (§4.5),
 *    collects `pemenang_juri_<n>` into `hasil_seri`, writes
 *    `tanggal_pertandingan` as `YYYY-MM-DD HH:mm:ss` (§7) and redirects to the
 *    posted `url`.
 *  - the announcement endpoints leave `status` untouched. Setting `SELESAI`
 *    (audit 03 §8.3.1 [F]) would make the *redirect target* — the gelanggang /
 *    dewan page, which resolves only the `BERJALAN` match — 404 immediately
 *    after the operator submits the form: a visible UI break, so the fix is
 *    deliberately not applied here. Winner propagation is driven by `pemenang`
 *    (`prosesPertandingan`/`findRootPertandingan`) and stays correct.
 *
 * Fixed (all on error/no-op paths unless noted):
 *  - the lost-update race (§8.3.11) — normalised rows + transactions, and the
 *    broadcast happens after commit;
 *  - `nomorJuri` is range-checked (1..5), `sudut`/`ronde`/`nilai` are validated
 *    instead of persisting junk (§7.4); an invalid event is a silent no-op (no
 *    broadcast), exactly like legacy's `return false` guards;
 *  - `skor_ronde` is written through the schema CHECK (`2.7` is truncated);
 *  - canonical reason enum + raw label (`alasan_kemenangan` /
 *    `alasan_kemenangan_label`), so `"Menang Teknk"` keeps rendering (§8.3.5);
 *  - a missing match no longer null-dereferences (§8.3.15): `mulaiPertandingan`
 *    returns `null`, the HTTP layer answers 404, score events are no-ops;
 *  - the announcement `url` is constrained to same-origin paths (`/…`) here and
 *    the PDF `printed_url` is constrained in the HTTP layer (plan §6 #2/#3);
 *  - lazy/blank initialisation treats `'{}'` as uninitialised (plan §6 #9),
 *    so a broken legacy blob is replaced by a valid payload instead of being
 *    left to crash the clients.
 */
import { and, eq, ne } from 'drizzle-orm'
import { config } from '../config'
import { db as appDb, type Db } from '../db/client'
import {
  addTandingPenilaian,
  deleteLastTandingPenilaian,
  findPertandingan,
  setScoringRound,
  updatePertandingan,
} from '../db/repos'
import { pertandingan as pertandinganTable, type Pertandingan, type Tournament } from '../db/schema'
import { nowStamp } from '../db/time'
import {
  tandingGelanggangScreenSchema,
  tandingHalamanNameSchema,
  tandingHalamanScreenSchema,
  type LiveTournamentHeader,
  type RequestParams,
  type TandingGelanggangScreen,
  type TandingHalamanScreen,
} from '../../shared/live'
import { ApiError } from '../modules/errors'
import { getPertandinganAktif, getPertandinganGelanggang, type PertandinganListItem } from './schedule-tanding'
import { tandingPayload, tandingPayloadForMatch, type TandingPayload } from './tanding-payload'

/* ------------------------------------------------------------------------- */
/* Constants and public types                                                 */
/* ------------------------------------------------------------------------- */

export const TANDING_JUDGE_MIN = 1
export const TANDING_JUDGE_MAX = config.scoring.judges
export const TANDING_RONDE_MIN = 1
export const TANDING_RONDE_MAX = config.scoring.tandingRounds

/** Values accepted for `pertandingan.status` (schema CHECK). */
const STATUSES = ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI'] as const
export type TandingStatus = (typeof STATUSES)[number]

/** `TandingHalaman` enum (`legacy/app/Enums/TandingHalaman.js`), insertion order preserved. */
export const TANDING_HALAMAN_LIST = [
  { name: 'DEWAN', label: 'Dewan Pertandingan' },
  { name: 'DISPLAY', label: 'Display Pertandingan' },
  { name: 'JURI', label: 'Juri Pertandingan' },
  { name: 'TIMER', label: 'Timer Pertandingan' },
] as const

export type TandingHalamanName = 'dewan' | 'display' | 'juri' | 'timer'

/** Lower-case whitelist of renderable live screens (plan §6 #7). */
export const TANDING_HALAMAN_NAMES: ReadonlySet<string> = new Set<TandingHalamanName>([
  'dewan',
  'display',
  'juri',
  'timer',
])

/** One raw score entry as the juri client sends it (`DigiSilat.Nilai`). */
export interface NilaiInput {
  sudut?: unknown
  ronde?: unknown
  indikator?: unknown
  nilai?: unknown
  nilaiString?: unknown
}

/** A validated score entry ready for the repo layer. */
export interface NormalisedNilai {
  sudut: 'merah' | 'biru'
  ronde: number
  indikator: '+' | '-' | null
  nilai: number
  nilaiString?: number | string
}

/* ------------------------------------------------------------------------- */
/* Small coercion helpers                                                     */
/* ------------------------------------------------------------------------- */

/** Local copy of the legacy loose numeric coercion (`number | numeric string`). */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function toInteger(value: unknown): number | null {
  const parsed = toNumber(value)
  return parsed === null ? null : Math.trunc(parsed)
}

/** `parseInt(string)` with `NaN` mapped to `null` (legacy `parseInt(undefined)`). */
function toIntOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number.parseInt(String(value), 10)
  return Number.isFinite(parsed) ? parsed : null
}

/** Legacy `TandingService.kontrolRonde`: bound to 1..3 (integers only, schema CHECK). */
export function clampRonde(ronde: number): number {
  const whole = Math.trunc(ronde)
  if (whole > TANDING_RONDE_MAX) return TANDING_RONDE_MAX
  if (whole < TANDING_RONDE_MIN) return TANDING_RONDE_MIN
  return whole
}

/** Lower-case corner of the arena, or `null` when invalid. */
export function parseSudut(value: unknown): 'merah' | 'biru' | null {
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase()
  return text === 'merah' || text === 'biru' ? text : null
}

/** Validate + normalise the `nilai` object of `input-skor` (audit 05 §7.4). */
export function normaliseNilai(value: NilaiInput): NormalisedNilai | null {
  if (value === null || typeof value !== 'object') return null
  const sudut = parseSudut(value.sudut)
  if (sudut === null) return null
  const ronde = toInteger(value.ronde)
  if (ronde === null) return null
  const points = toNumber(value.nilai)
  if (points === null) return null

  let indikator: '+' | '-' | null = null
  if (value.indikator === '+' || value.indikator === '-') indikator = value.indikator

  const normalised: NormalisedNilai = {
    sudut,
    ronde: clampRonde(ronde),
    indikator,
    nilai: Math.trunc(points),
  }
  // `nilaiString` keeps the legacy union (number for plain points, string for
  // combos). `undefined` means the legacy entry had no such key at all.
  if (typeof value.nilaiString === 'number' && Number.isFinite(value.nilaiString)) {
    normalised.nilaiString = value.nilaiString
  } else if (typeof value.nilaiString === 'string') {
    normalised.nilaiString = value.nilaiString
  }
  return normalised
}

/** Normalise a posted status; `null` means "no status ⇒ start the match". */
function normaliseStatusInput(value: unknown): TandingStatus | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') {
    if (typeof value === 'number' && Number.isFinite(value)) return null
    return null
  }
  const text = value.trim().toUpperCase()
  if (text === '') return null
  return (STATUSES as readonly string[]).includes(text) ? (text as TandingStatus) : 'BELUM_DIMULAI'
}

/**
 * `underscore.string.isBlank` semantics plus the `'{}'` fix (plan §6 #9): the
 * legacy blob initialiser ran for `null`/whitespace only, leaving the broken
 * `'{}'` seni/tanding rows to crash the clients. The rewrite treats `'{}'` as
 * uninitialised too.
 */
export function isBlankPertandinganData(raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) return true
  const text = raw.trim()
  return text === '' || text === '{}'
}

/* ------------------------------------------------------------------------- */
/* Winner-reason canonicalisation (mirrors src/db/import.ts)                  */
/* ------------------------------------------------------------------------- */

export type TandingReasonCanonical = NonNullable<Pertandingan['alasan_kemenangan']>

const REASON_BY_NORMALISED: Readonly<Record<string, TandingReasonCanonical>> = {
  'menang angka': 'MENANG_ANGKA',
  'menang teknik': 'MENANG_TEKNIK',
  'menang teknk': 'MENANG_TEKNIK', // seeded typo for "Teknik"
  'menang tehnik': 'MENANG_TEKNIK',
  'menang mutlak': 'MENANG_MUTLAK',
  'menang wmp': 'MENANG_WMP',
  'menang w.m.p': 'MENANG_WMP',
  'menang w m p': 'MENANG_WMP',
  'menang undur diri': 'MENANG_UNDUR_DIRI',
  'menang diskualifikasi': 'MENANG_DISKUALIFIKASI',
  'menang bye': 'MENANG_BYE',
}

const CANONICAL_REASONS: ReadonlySet<string> = new Set<TandingReasonCanonical>([
  'MENANG_ANGKA',
  'MENANG_TEKNIK',
  'MENANG_MUTLAK',
  'MENANG_WMP',
  'MENANG_UNDUR_DIRI',
  'MENANG_DISKUALIFIKASI',
  'MENANG_BYE',
  'LAINNYA',
])

export interface NormalisedReason {
  canonical: TandingReasonCanonical | null
  /** The raw label legacy stored (`"Menang Teknk"`), shown by the views. */
  label: string | null
}

/**
 * Map a posted reason to the schema enum + keep the raw label (audit 03 §8.3.5).
 * Empty/missing input yields `{null, null}` instead of legacy's
 * `alasan.toLowerCase()` null-dereference.
 */
export function normaliseReason(raw: unknown): NormalisedReason {
  if (raw === null || raw === undefined) return { canonical: null, label: null }
  const label = String(raw)
  if (label.trim() === '') return { canonical: null, label: null }
  const probe = label.trim().toLowerCase().replace(/\s+/g, ' ')
  const uppercase = probe.toUpperCase()
  if (CANONICAL_REASONS.has(uppercase)) {
    return { canonical: uppercase as TandingReasonCanonical, label }
  }
  return { canonical: REASON_BY_NORMALISED[probe] ?? 'LAINNYA', label }
}

/* ------------------------------------------------------------------------- */
/* Reads                                                                      */
/* ------------------------------------------------------------------------- */

/**
 * Fresh frozen `data-pertandingan` payload for a match (legacy
 * `TandingService.getPertandinganData`), rebuilt from normalised rows.
 * Returns `null` for an unknown id (no broadcast / 404).
 */
export function getTandingMatchData(
  pertandinganId: number,
  database: Db = appDb(),
): TandingPayload | null {
  const id = toInteger(pertandinganId)
  if (id === null) return null
  return tandingPayload(id, database)
}

/* ------------------------------------------------------------------------- */
/* Score writes (socket events)                                               */
/* ------------------------------------------------------------------------- */

/** Touch the match row exactly like legacy `Pertandingan.save()` did. */
function touchPertandingan(pertandinganId: number, database: Db): void {
  updatePertandingan(pertandinganId, {}, database)
}

/**
 * `input-skor` — append one judge entry (legacy `TandingService.inputSkor`).
 *
 * A row insert cannot lose a concurrent judge's entry (audit 05 §7.2); the
 * payload is re-read after the write so the caller broadcasts fresh state.
 * Returns `null` (no broadcast) for an unknown match or an invalid entry.
 */
export function inputSkor(
  pertandinganId: number,
  nomorJuri: number,
  nilai: NilaiInput,
  database: Db = appDb(),
): TandingPayload | null {
  const id = toInteger(pertandinganId)
  if (id === null || !findPertandingan(id, database)) return null
  const judge = toInteger(nomorJuri)
  if (judge === null || judge < TANDING_JUDGE_MIN || judge > TANDING_JUDGE_MAX) return null
  const entry = normaliseNilai(nilai)
  if (entry === null) return null

  addTandingPenilaian(
    {
      pertandingan_id: id,
      juri_no: judge,
      sudut: entry.sudut,
      ronde: entry.ronde,
      indikator: entry.indikator,
      nilai: entry.nilai,
      nilaiString: entry.nilaiString,
    },
    database,
  )
  touchPertandingan(id, database)
  return getTandingMatchData(id, database)
}

/**
 * `hapus-skor` — remove the **last** entry matching `(juri, ronde, sudut)`
 * (legacy `findLastIndex` semantics). Returns `null` when nothing matched, which
 * suppresses the broadcast exactly like legacy's `return null` guard.
 */
export function hapusSkor(
  pertandinganId: number,
  nomorJuri: number,
  ronde: number,
  sudut: string,
  database: Db = appDb(),
): TandingPayload | null {
  const id = toInteger(pertandinganId)
  if (id === null || !findPertandingan(id, database)) return null
  const judge = toInteger(nomorJuri)
  if (judge === null || judge < TANDING_JUDGE_MIN || judge > TANDING_JUDGE_MAX) return null
  const corner = parseSudut(sudut)
  if (corner === null) return null
  const round = toInteger(ronde)
  if (round === null) return null

  // NB: no clamping here — legacy compared the raw round with strict equality.
  const removed = deleteLastTandingPenilaian(id, judge, corner, round, database)
  if (!removed) return null
  touchPertandingan(id, database)
  return getTandingMatchData(id, database)
}

/**
 * `kontrol-ronde` — clamp to 1..3 and persist the scoring round (legacy
 * `TandingService.kontrolRonde`). Returns the persisted (bare) round, which the
 * realtime layer broadcasts as a number.
 */
export function kontrolRonde(
  pertandinganId: number,
  ronde: number,
  database: Db = appDb(),
): number {
  const id = toInteger(pertandinganId)
  const requested = toNumber(ronde)
  const clamped = clampRonde(requested ?? TANDING_RONDE_MIN)
  // Legacy threw on a missing row; the rewrite keeps the caller alive and
  // simply skips the write (the realtime handler still broadcasts the round).
  if (id !== null && findPertandingan(id, database)) {
    setScoringRound(id, clamped, database)
  }
  return clamped
}

/* ------------------------------------------------------------------------- */
/* Match lifecycle (`mulai-pertandingan`)                                     */
/* ------------------------------------------------------------------------- */

export interface MulaiPertandinganResult {
  pertandingan: Pertandingan
  status: TandingStatus
  /** True when the legacy lazy `data_pertandingan` initialiser ran. */
  initialised: boolean
}

/**
 * `TandingController.mulaiPertandingan` (`legacy/.../TandingController.js:17-46`).
 *
 * ```text
 * {id, nomor_gelanggang, status}
 * if (!status): reset every BERJALAN match of the venue to BELUM_DIMULAI,
 *               set this match BERJALAN
 * else:        set this match to the posted status
 * if (data_pertandingan blank): initialise it
 * ```
 *
 * Transactional (status reset + target update + init are one write unit).
 * Returns `null` for an unknown id (legacy null-dereferenced → 500).
 */
export function mulaiPertandingan(
  pertandinganId: number,
  nomorGelanggang: number | string | null | undefined = null,
  status: unknown = null,
  database: Db = appDb(),
): MulaiPertandinganResult | null {
  const id = toInteger(pertandinganId)
  if (id === null) return null
  const match = findPertandingan(id, database)
  if (!match) return null

  const requestedStatus = normaliseStatusInput(status)
  const venue = toInteger(nomorGelanggang) ?? match.nomor_gelanggang

  let initialised = false
  const updated = database.transaction((tx) => {
    if (requestedStatus === null && venue !== null) {
      // Legacy `where({nomor_gelanggang, status:"BERJALAN"})` reset (audit 03 §4.2).
      tx.update(pertandinganTable)
        .set({ status: 'BELUM_DIMULAI', updated_at: nowStamp() })
        .where(
          and(
            eq(pertandinganTable.nomor_gelanggang, venue),
            eq(pertandinganTable.tournament_id, match.tournament_id),
            eq(pertandinganTable.status, 'BERJALAN'),
            ne(pertandinganTable.id, id),
          ),
        )
        .run()
    }

    updatePertandingan(
      id,
      { status: requestedStatus ?? 'BERJALAN' },
      tx,
    )

    let row = findPertandingan(id, tx) as Pertandingan
    // Legacy lazy init: `if (data_pertandingan == null || isBlank(...))`.
    // The deprecated column is inert (the app recomposes the payload from rows)
    // but is still written for legacy-DB/export compatibility.
    if (isBlankPertandinganData(row.data_pertandingan)) {
      const init = tandingPayloadForMatch(row, tx)
      row = updatePertandingan(
        id,
        { data_pertandingan: JSON.stringify(init) },
        tx,
      ) as Pertandingan
      initialised = true
    }
    return row
  })

  return { pertandingan: updated, status: updated.status as TandingStatus, initialised }
}

/* ------------------------------------------------------------------------- */
/* Winner announcements                                                       */
/* ------------------------------------------------------------------------- */

export type AnnouncementResult<T> =
  | ({ ok: true } & T)
  | { ok: false; status: 400 | 404; error: string }

export interface PengumumanPemenangInput {
  pertandingan_id: unknown
  sudut: unknown
  alasan?: unknown
  skor_merah?: unknown
  skor_biru?: unknown
  /** Injectable clock for deterministic tests. */
  now?: Date
}

export interface PengumumanPemenangBaruInput extends PengumumanPemenangInput {
  alasan_kemenangan?: unknown
  poin_merah?: unknown
  poin_biru?: unknown
  /** The posted redirect target (legacy `url` hidden field). */
  url?: unknown
  /** Merged query+body (`request.all()`), used for `pemenang_juri_<n>`. */
  values?: Record<string, unknown>
}

export interface HasilSeriEntry {
  nomor_juri: string
  pemenang: string
}

/**
 * Constrain a posted redirect target to a **same-origin path** (plan §6 #3):
 * only `/…` is accepted (never `//host` or `/\host`), everything else → `/`.
 */
export function sameOriginRedirectTarget(raw: unknown): string {
  if (typeof raw !== 'string') return '/'
  const value = raw.trim()
  if (value === '' || !value.startsWith('/')) return '/'
  if (value.startsWith('//') || value.startsWith('/\\')) return '/'
  if (/[\\\u0000-\u001f]/.test(value)) return '/'
  return value
}

/**
 * `TandingController.pengumumanPemenang` (`:80-101`) — legacy JSON API.
 * `skor_merah`/`skor_biru` are the operator-typed points (`parseInt`, `NaN` →
 * `null`); status is left untouched (legacy parity, see module header).
 */
export function pengumumanPemenang(
  input: PengumumanPemenangInput,
  database: Db = appDb(),
): AnnouncementResult<{ pertandingan: Pertandingan }> {
  const id = toInteger(input.pertandingan_id)
  if (id === null) return { ok: false, status: 400, error: 'pertandingan_id is required' }
  if (!findPertandingan(id, database)) {
    return { ok: false, status: 404, error: 'pertandingan not found' }
  }
  const sudut = parseSudut(input.sudut)
  if (sudut === null) return { ok: false, status: 400, error: 'sudut must be merah or biru' }

  const reason = normaliseReason(input.alasan)
  const pertandingan = database.transaction((tx) =>
    updatePertandingan(
      id,
      {
        pemenang: sudut === 'merah' ? 'MERAH' : 'BIRU',
        alasan_kemenangan: reason.canonical,
        alasan_kemenangan_label: reason.label,
        skor_merah: toIntOrNull(input.skor_merah),
        skor_biru: toIntOrNull(input.skor_biru),
        tanggal_pertandingan: nowStamp(input.now ?? new Date()),
      },
      tx,
    ),
  ) as Pertandingan

  return { ok: true, pertandingan }
}

/** Collect the posted `pemenang_juri_<n>` radios into the legacy `hasil_seri`. */
export function collectHasilSeri(values: Record<string, unknown> | undefined): HasilSeriEntry[] {
  if (!values) return []
  const entries: HasilSeriEntry[] = []
  for (const [key, raw] of Object.entries(values)) {
    const match = /^pemenang_juri_(\d+)$/.exec(key)
    if (!match) continue
    const value = Array.isArray(raw) ? raw[0] : raw
    if (value === null || value === undefined || value === '') continue
    entries.push({ nomor_juri: String(match[1]), pemenang: String(value) })
  }
  // Deterministic judge order regardless of form serialisation order.
  return entries.sort((left, right) => Number(left.nomor_juri) - Number(right.nomor_juri))
}

/**
 * `TandingController.pengumumanPemenangBaru` (`:103-151`) — the live dewan form.
 *
 * - reason comparison is `alasanKemenangan == 'menang angka'` (lower-cased,
 *   canonicalised here);
 * - `menang angka` stores the real `poin_merah`/`poin_biru` **and** the
 *   per-judge tie-break list;
 * - every other reason stores the `1/0 | 0/1` win flag (audit 03 §8.3.6);
 * - the returned `redirect` is a same-origin path or `/` (open-redirect fix,
 *   plan §6 #3).
 */
export function pengumumanPemenangBaru(
  input: PengumumanPemenangBaruInput,
  database: Db = appDb(),
): AnnouncementResult<{ pertandingan: Pertandingan; redirect: string }> {
  const id = toInteger(input.pertandingan_id)
  if (id === null) return { ok: false, status: 400, error: 'pertandingan_id is required' }
  if (!findPertandingan(id, database)) {
    return { ok: false, status: 404, error: 'pertandingan not found' }
  }
  const sudut = parseSudut(input.sudut)
  if (sudut === null) return { ok: false, status: 400, error: 'sudut must be merah or biru' }

  const reason = normaliseReason(input.alasan_kemenangan ?? input.alasan)
  const isMenangAngka = reason.canonical === 'MENANG_ANGKA'

  const patch: Parameters<typeof updatePertandingan>[1] = {
    pemenang: sudut === 'merah' ? 'MERAH' : 'BIRU',
    alasan_kemenangan: reason.canonical,
    alasan_kemenangan_label: reason.label,
    tanggal_pertandingan: nowStamp(input.now ?? new Date()),
  }

  if (isMenangAngka) {
    patch.skor_merah = toIntOrNull(input.poin_merah)
    patch.skor_biru = toIntOrNull(input.poin_biru)
    // Legacy always wrote `hasil_seri` for "menang angka" (an empty list when
    // no radio was posted); it is only used by the display glow (audit 05 §6.4).
    patch.hasil_seri = JSON.stringify(collectHasilSeri(input.values))
  } else if (sudut === 'merah') {
    patch.skor_merah = 1
    patch.skor_biru = 0
  } else {
    patch.skor_merah = 0
    patch.skor_biru = 1
  }

  const pertandingan = database.transaction((tx) => updatePertandingan(id, patch, tx)) as Pertandingan
  return {
    ok: true,
    pertandingan,
    redirect: sameOriginRedirectTarget(input.url),
  }
}

/* ------------------------------------------------------------------------- */
/* Live page data (gelanggang operator page + the four screens)               */
/* ------------------------------------------------------------------------- */

export interface TandingGelanggangPage {
  nomor_gelanggang: string
  halaman: typeof TANDING_HALAMAN_LIST
  pertandinganList: PertandinganListItem[]
  pertandinganAktif: PertandinganListItem | null
}

/**
 * `TandingController.gelanggang` (`:48-63`) locals:
 * `{nomor_gelanggang, halaman: Halaman.list, pertandinganList, pertandinganAktif}`.
 */
export function getTandingGelanggangPage(
  nomorGelanggang: string | number,
  tournamentId: number,
  database: Db = appDb(),
): TandingGelanggangPage {
  const pertandinganList = getPertandinganGelanggang(nomorGelanggang, tournamentId, database)
  return {
    nomor_gelanggang: String(nomorGelanggang),
    halaman: TANDING_HALAMAN_LIST,
    pertandinganList,
    pertandinganAktif:
      pertandinganList.find((pertandingan) => pertandingan.status.name === 'BERJALAN') ?? null,
  }
}

/**
 * `TandingController.halaman` (`:65-78`): resolve the **running** match of the
 * arena (legacy `getPertandinganAktif`). Returns `null` when nothing runs — the
 * HTTP layer answers 404 instead of legacy's template null-dereference 500
 * (plan §6 #7).
 */
export function getTandingHalamanData(
  nomorGelanggang: string | number,
  tournamentId: number,
  database: Db = appDb(),
): PertandinganListItem | null {
  const venue = toInteger(nomorGelanggang)
  if (venue === null) return null
  return getPertandinganAktif(venue, tournamentId, database)
}

/** The match, or 404 when it is missing or belongs to another tournament. */
export function requireTandingInTournament(database: Db, tournamentId: number, id: number): Pertandingan {
  const match = findPertandingan(id, database)
  if (!match || match.tournament_id !== tournamentId) {
    throw new ApiError('NOT_FOUND', 'Pertandingan tidak ditemukan.')
  }
  return match
}

/** Tournament header as the live screens show it. */
function liveHeader(tournament: Tournament): LiveTournamentHeader {
  return {
    id: tournament.id,
    nama: tournament.nama,
    tempat: tournament.tempat,
    waktu: tournament.waktu,
    logo_1: tournament.logo_1,
    logo_2: tournament.logo_2,
  }
}

function requireNomor(nomor: string): string {
  const value = nomor.trim()
  if (!value) throw new ApiError('BAD_REQUEST', 'Parameter nomor_gelanggang wajib diisi.')
  return value
}

/** Same-origin SPA page path of an arena screen (the dewan PDF form appends `?for_printed=1`). */
function arenaPagePath(tournamentId: number, nomor: string, halaman?: TandingHalamanName): string {
  const base = `/turnamen/${tournamentId}/tanding/gelanggang/${encodeURIComponent(nomor)}`
  return halaman ? `${base}/${halaman}` : base
}

/** The operator (gelanggang) screen payload for `GET .../live/tanding/arenas/:nomor`. */
export function loadTandingGelanggangScreen(
  database: Db,
  tournament: Tournament,
  nomor: string,
): TandingGelanggangScreen {
  const nomorGelanggang = requireNomor(nomor)
  const page = getTandingGelanggangPage(nomorGelanggang, tournament.id, database)

  return tandingGelanggangScreenSchema.parse({
    role: 'admin',
    nomor_gelanggang: page.nomor_gelanggang,
    tournament: liveHeader(tournament),
    halaman: TANDING_HALAMAN_LIST.map((entry) => ({
      name: entry.name,
      label: entry.label,
      slug: entry.name.toLowerCase(),
    })),
    pertandinganList: page.pertandinganList.map(({ version: _version, ...row }) => row),
    pertandinganAktif: page.pertandinganAktif
      ? (({ version: _version, ...row }) => row)(page.pertandinganAktif)
      : null,
    currentUrl: arenaPagePath(tournament.id, page.nomor_gelanggang),
  })
}

/** One of the four arena role screens for `GET .../live/tanding/arenas/:nomor/:halaman`. */
export function loadTandingHalamanScreen(
  database: Db,
  tournament: Tournament,
  nomor: string,
  halamanRaw: string,
  requestParams: RequestParams = {},
): TandingHalamanScreen {
  const nomorGelanggang = requireNomor(nomor)
  const halaman = halamanRaw.trim().toLowerCase()
  if (!TANDING_HALAMAN_NAMES.has(halaman)) {
    throw new ApiError('NOT_FOUND', `Halaman tidak ditemukan: ${halamanRaw}`)
  }
  const role: TandingHalamanName = tandingHalamanNameSchema.parse(halaman)

  const pertandingan = getTandingHalamanData(nomorGelanggang, tournament.id, database)
  if (!pertandingan) {
    throw new ApiError(
      'NOT_FOUND',
      `Tidak ada pertandingan yang berjalan di gelanggang ${nomorGelanggang}.`,
    )
  }

  // `for_printed` is truthy in the Edge template for any non-empty value
  // (`@if(!request_params.for_printed)`), so `"0"` also hides the actions.
  const forPrinted = Boolean(requestParams.for_printed)

  return tandingHalamanScreenSchema.parse({
    role,
    nomor_gelanggang: nomorGelanggang,
    tournament: liveHeader(tournament),
    pertandingan: (({ version: _version, ...row }) => row)(pertandingan),
    request_params: requestParams,
    forPrinted,
    initialPayload: getTandingMatchData(pertandingan.id, database),
    currentUrl: arenaPagePath(tournament.id, nomorGelanggang, role),
  })
}
