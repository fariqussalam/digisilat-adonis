/**
 * Seni live engine — the P5 scoring/publish port of `legacy/app/Services/SeniService.js`.
 *
 * Scope: tunggal / ganda / regu performance scoring, the five-juror aggregate and
 * the "Pengumuman Skor" publish. Scheduling lives in `src/domain/jadwal-seni.ts`;
 * this module only owns the score tree and the realtime service registration.
 *
 * ## Score model (audit 04 §3, class **P** = preserve)
 *
 * Exactly five jurors keyed `"1".."5"`.
 *
 * - tunggal: 14 hard-coded jurus values (sum 100); regu: 12 (sum 100).
 *   `nilaiJurus = base + Σ pengurangan(-1)`; `totalJuri = Σ nilaiJurus + Σ hukuman(-5/-10) + kemantapan`.
 * - ganda: `totalJuri = nilaiSerangBela + nilaiKemantapan + nilaiPenghayatan − Σ(weighted penalties)`,
 *   every penalty counter costs 5 except `w-10` which costs 10.
 * - published total = **sum of the three middle juror totals** after dropping the
 *   single highest and the single lowest juror (no average, no rounding). Ties:
 *   the lowest-numbered juror wins for both max and min; only one of each is
 *   dropped, so tied values stay in the total (fixtures: tunggal 456, ganda 216).
 *
 * The aggregate itself is shared with the payload composer (`hitungSkorSeni` in
 * `src/domain/payloads/seni.ts`) so the broadcast payload and the stored result
 * can never disagree.
 *
 * ## Persistence
 *
 * The legacy whole-JSON read-modify-write is replaced by normalised
 * `seni_penilaian` rows written through `src/db/repos.ts`. Every mutation is
 * transactional (the repo helpers open a transaction / the publish and init paths
 * wrap theirs), so two rapid judge events can no longer lose an update
 * (REWRITE_PLAN §6 deviation 4, audit 04 B19). Reads recompose the frozen legacy
 * `data-pertandingan-seni` document from those rows via
 * `src/domain/payloads/seni.ts`; the deprecated `data_pertandingan` blob is never
 * served.
 *
 * ## Deliberate fixes (documented in the task report; none changes a happy-path payload key)
 *
 * - publish derives the formula from the match's DB category, never from the
 *   socket handshake `query.type` (audit 04 B17). The handshake argument is kept
 *   for signature compatibility only.
 * - publish marks the match `SELESAI` (audit 04 B17/B22: "seni never sets
 *   SELESAI"). The screens keep rendering because `SeniController.halaman` can
 *   still resolve a just-published match (see `jadwal-seni.getSeniPageData`).
 * - an uninitialised match (`data_pertandingan` NULL/`'{}'`) has no juror tree:
 *   reads still emit the exact legacy broken payload (socket fixture) but score
 *   mutations are a safe no-op instead of a `TypeError` (audit 04 B4/B20).
 * - juror numbers, jurus numbers and penalty categories are validated; the
 *   penalty value is derived server-side (`w-10 → -10`, else `-5`) instead of
 *   trusting arbitrary client numbers (audit 04 B13/B14/B15).
 * - ganda `diskualifikasi` is surfaced in the payload (the composer only did
 *   that for tunggal/regu) so the frozen ganda screens show `DIS`.
 */
import { config } from '../config'
import { db as appDb, type Db } from '../db/client'
import {
  addSeniHukuman,
  addSeniPengurangan,
  clearSeniGandaHukuman,
  clearSeniHukuman,
  findKategoriSeni,
  findPertandinganSeni,
  incrementSeniGandaHukuman,
  listSeniPenilaian,
  publishSeniScore,
  replaceSeniPenilaian,
  setPertandinganSeniStatus,
  setSeniGandaNilai,
  setSeniJuriDiskualifikasi,
  setSeniKemantapan,
  updatePertandinganSeni,
} from '../db/repos'
import type { KategoriSeni, PertandinganSeni, Tournament } from '../db/schema'
import { seniHalamanScreenSchema, seniPoolScreenSchema, type SeniHalamanScreen, type SeniPoolScreen, type SeniScheduleRow, type SeniTournamentHeader } from '../../shared/live-seni'
import {
  GANDA_HUKUMAN_KEYS,
  daftarNilaiRegu,
  daftarNilaiTunggal,
  hitungSkorSeni,
  seniPayloadForMatch,
  type SeniJuri,
  type SeniJuriGanda,
  type SeniJuriTunggalRegu,
  type SeniPayload as DomainSeniPayload,
} from './seni-payload'
import type { SeniScheduleRow as DomainScheduleRow } from './schedule-seni'
import { ApiError } from '../modules/errors'

/* ------------------------------------------------------------------------- */
/* Constants                                                                  */
/* ------------------------------------------------------------------------- */

/** The five-juror model is fixed (audit 04 §3.4). */
export const SENI_JUROR_COUNT = config.scoring.seniJurors

/** Tunggal/regu penalty categories accepted by the juri screens. */
export const SENI_HUKUMAN_KATEGORI = [
  'keluar-garis',
  'salah-pakaian',
  'mengeluarkan-suara',
  'senjata-lepas',
  'w-5',
  'w-10',
] as const

const SENI_HUKUMAN_KATEGORI_SET: ReadonlySet<string> = new Set(SENI_HUKUMAN_KATEGORI)

/** Ganda component selector -> stored `component` name. */
const GANDA_COMPONENT_BY_KATEGORI: Readonly<Record<string, 'serang_bela' | 'kemantapan' | 'penghayatan'>> = {
  'teknik-serang-bela': 'serang_bela',
  kekompakan: 'kemantapan',
  penghayatan: 'penghayatan',
}

const GANDA_HUKUMAN_KEY_SET: ReadonlySet<string> = new Set(GANDA_HUKUMAN_KEYS)

export type TipeSeni = 'tunggal' | 'ganda' | 'regu'

const SENI_STATUSES = ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI'] as const
type SeniStatus = (typeof SENI_STATUSES)[number]

function isSeniStatus(value: unknown): value is SeniStatus {
  return typeof value === 'string' && (SENI_STATUSES as readonly string[]).includes(value)
}

/* ------------------------------------------------------------------------- */
/* Type derivation — fixed `getTipeSeni` (audit 04 B1)                        */
/* ------------------------------------------------------------------------- */

/**
 * Legacy `PertandinganService.getTipeSeni` with the comma-operator bug fixed.
 *
 * The exact uppercase `jenis` column is authoritative (the clean schema
 * guarantees `TUNGGAL|GANDA|REGU`); the legacy name sniff is kept only as a
 * fallback for rows imported from a legacy DB with a NULL/invalid `jenis`.
 *
 * The buggy legacy code was:
 *
 * ```js
 * } else if (s.include(nama), 'ganda') {   // comma operator: always truthy
 * } else if (s.include(nama), 'regu') {    // unreachable
 * ```
 *
 * so every category that did not literally contain "tunggal" collapsed to
 * ganda. The corrected order is tunggal -> ganda -> regu, and the uppercase
 * `jenis` check runs first (legacy ran it last, after the broken sniff).
 */
export function getTipeSeni(
  kategori: Pick<KategoriSeni, 'nama' | 'jenis'> | { nama?: string | null; jenis?: string | null } | null | undefined,
): TipeSeni {
  const jenis = String(kategori?.jenis ?? '')
    .trim()
    .toUpperCase()
  if (jenis === 'TUNGGAL') return 'tunggal'
  if (jenis === 'GANDA') return 'ganda'
  if (jenis === 'REGU') return 'regu'

  const nama = String(kategori?.nama ?? '').toLowerCase()
  if (nama.includes('tunggal')) return 'tunggal'
  if (nama.includes('ganda')) return 'ganda'
  if (nama.includes('regu')) return 'regu'

  // Legacy fallback: anything that is not recognised is treated as ganda.
  return 'ganda'
}

/* ------------------------------------------------------------------------- */
/* Payload composition (rows -> frozen legacy document)                       */
/* ------------------------------------------------------------------------- */

function isTunggalReguJuri(juri: SeniJuri): juri is SeniJuriTunggalRegu {
  return Array.isArray((juri as SeniJuriTunggalRegu).daftarNilai)
}

function isGandaJuri(juri: SeniJuri): juri is SeniJuriGanda {
  const penalties = (juri as SeniJuriGanda).nilaiHukuman
  return typeof penalties === 'object' && penalties !== null
}

function isValidJuriNo(nomorJuri: number): boolean {
  return Number.isInteger(nomorJuri) && nomorJuri >= 1 && nomorJuri <= SENI_JUROR_COUNT
}

/**
 * Compose the live payload. Identical to `seniPayloadForMatch` plus the ganda
 * diskualifikasi flag the shared composer omits (it only adds `diskualifikasi`
 * to the tunggal/regu juror shape). Uninitialised matches keep the exact legacy
 * five-key payload.
 */
export function composeLivePayload(
  pertandinganSeniId: number,
  database: Db = appDb(),
): DomainSeniPayload | null {
  const match = findPertandinganSeni(pertandinganSeniId, database)
  if (!match) return null

  const payload = seniPayloadForMatch(match, database)
  if (payload.dewanJuri) {
    const disqualified = new Set(
      listSeniPenilaian(pertandinganSeniId, undefined, database)
        .filter((row) => row.kind === 'diskualifikasi')
        .map((row) => row.juri_no),
    )
    if (disqualified.size > 0) {
      payload.diskualifikasi = 1
      for (const juriNo of disqualified) {
        const juri = payload.dewanJuri[String(juriNo)]
        if (!juri || 'diskualifikasi' in juri) continue
        ;(juri as { diskualifikasi?: boolean }).diskualifikasi = true
      }
    }
  }
  return payload
}

/**
 * `get-data-pertandingan-seni` — the read path. Returns `null` for an unknown
 * id (the realtime transport suppresses the emit instead of broadcasting a
 * `null` that crashed the legacy page JS, audit 04 B20).
 */
export async function getSeniMatchData(
  pertandinganId: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  return composeLivePayload(pertandinganId, database)
}

/* ------------------------------------------------------------------------- */
/* Initialisation ("Mulai Pertandingan")                                      */
/* ------------------------------------------------------------------------- */

function daftarNilaiEntries(jenis: 'tunggal' | 'regu') {
  const daftar = jenis === 'tunggal' ? daftarNilaiTunggal() : daftarNilaiRegu()
  return daftar.map((jurus, posisi) => ({
    kind: 'daftar_nilai' as const,
    component: String(jurus.nomorJurus),
    value: jurus.jumlahNilai,
    posisi,
  }))
}

/**
 * `SeniService.getInitDataPertandinganSeni` equivalent: materialise the juror
 * tree in `seni_penilaian` and mark the match initialised.
 *
 * Legacy skipped initialisation when `data_pertandingan` was non-blank, which
 * meant the seeded `'{}'` rows could never initialise (audit 04 B4). The clean
 * schema tracks the same fact with `is_initialised` (set by the importer from
 * the presence of `dewanJuri`), so `NULL`/`''`/`'{}'`/`'[]'` imported rows are
 * all treated as uninitialised here.
 *
 * The whole write is one transaction: a failure leaves the row uninitialised,
 * and the next "Mulai" retries cleanly instead of duplicating rows.
 */
export function initialiseSeniMatch(
  pertandinganSeniId: number,
  database: Db = appDb(),
): PertandinganSeni | null {
  const match = findPertandinganSeni(pertandinganSeniId, database)
  if (!match) return null
  if (match.is_initialised) return match

  const jenis = getTipeSeni(findKategoriSeni(match.kategori_id, database))

  database.transaction((tx) => {
    const txDb = tx as unknown as Db
    for (let juri = 1; juri <= SENI_JUROR_COUNT; juri++) {
      // Ganda has no jurus list; the composer synthesises the zero components and
      // the seven zero penalty counters from an empty row set.
      const entries = jenis === 'ganda' ? [] : daftarNilaiEntries(jenis)
      replaceSeniPenilaian(pertandinganSeniId, juri, entries, txDb)
    }
    updatePertandinganSeni(pertandinganSeniId, { is_initialised: 1, diskualifikasi: 0 }, txDb)
  })

  return findPertandinganSeni(pertandinganSeniId, database) ?? null
}

/* ------------------------------------------------------------------------- */
/* Mutation guard                                                             */
/* ------------------------------------------------------------------------- */

interface LiveContext {
  match: PertandinganSeni
  payload: DomainSeniPayload
  dewanJuri: Record<string, SeniJuri>
}

function liveContext(pertandinganId: number, database: Db): LiveContext | null {
  const match = findPertandinganSeni(pertandinganId, database)
  if (!match || !match.is_initialised) return null
  const payload = composeLivePayload(pertandinganId, database)
  if (!payload || !payload.dewanJuri) return null
  return { match, payload, dewanJuri: payload.dewanJuri }
}

/* ------------------------------------------------------------------------- */
/* Tunggal / regu events                                                      */
/* ------------------------------------------------------------------------- */

/**
 * `input-skor-pengurangan` — one −1 per jurus click.
 *
 * Legacy returned `false` (no save, no broadcast) when the jurus was already
 * exhausted below 1; the same guard is preserved. Unknown jurus numbers and
 * out-of-range jurors are rejected instead of throwing (`getNilaiJurus` legacy
 * crashed on an unknown jurus, audit 04 B13).
 */
export async function inputSkorPengurangan(
  pertandinganId: number,
  nomorJuri: number,
  nilai: { nomorJurus?: unknown; nilai?: unknown },
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri) || !nilai || nilai.nomorJurus === undefined) return null
  const nomorJurus = Number(nilai.nomorJurus)
  if (!Number.isFinite(nomorJurus)) return null

  const context = liveContext(pertandinganId, database)
  if (!context) return null

  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isTunggalReguJuri(juri)) return null

  const jurus = juri.daftarNilai.find((entry) => Number(entry.nomorJurus) === nomorJurus)
  if (!jurus) return null

  const pengurangan = (juri.pengurangan ?? [])
    .filter((entry) => Number(entry.nomorJurus) === nomorJurus)
    .reduce((sum, entry) => sum + Number(entry.nilai), 0)
  if (jurus.jumlahNilai + pengurangan < 1) return null

  addSeniPengurangan(pertandinganId, nomorJuri, nomorJurus, database)
  return composeLivePayload(pertandinganId, database)
}

/** `input-skor-kemantapan` — set (not append) the juror stability value. */
export async function inputSkorKemantapan(
  pertandinganId: number,
  nomorJuri: number,
  nilai: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri) || !Number.isFinite(nilai)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isTunggalReguJuri(juri)) return null

  setSeniKemantapan(pertandinganId, nomorJuri, Math.trunc(nilai), database)
  return composeLivePayload(pertandinganId, database)
}

/**
 * `input-skor-hukuman` — append a tunggal/regu penalty.
 *
 * The legacy service trusted the client `nilai`; the UI always sends −5 / −10
 * (`w-10 → -10`, everything else → −5). The server now derives that value from
 * the category and rejects unknown categories (audit 04 B14).
 */
export async function inputSkorHukuman(
  pertandinganId: number,
  nomorJuri: number,
  hukuman: { kategori?: unknown; nilai?: unknown },
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri) || !hukuman) return null
  const kategori = typeof hukuman.kategori === 'string' ? hukuman.kategori : ''
  if (!SENI_HUKUMAN_KATEGORI_SET.has(kategori)) return null

  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isTunggalReguJuri(juri)) return null

  const nilai = kategori === 'w-10' ? -10 : -5
  addSeniHukuman(pertandinganId, nomorJuri, kategori, nilai, database)
  return composeLivePayload(pertandinganId, database)
}

/** `hapus-skor-hukuman` — clear every penalty entry of one juror. */
export async function hapusSkorHukuman(
  pertandinganId: number,
  nomorJuri: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isTunggalReguJuri(juri)) return null

  clearSeniHukuman(pertandinganId, nomorJuri, database)
  return composeLivePayload(pertandinganId, database)
}

/**
 * `set-diskualifikasi` — per-juror DIS flag.
 *
 * Legacy kept this flag only inside the juror JSON and never wrote
 * `pertandingan_seni.diskualifikasi`; that top-level column stays untouched
 * (audit 04 B16). The flag is visible on both the tunggal/regu and ganda screens.
 */
export async function setDiskualifikasi(
  pertandinganId: number,
  nomorJuri: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  if (!context.dewanJuri[String(nomorJuri)]) return null

  setSeniJuriDiskualifikasi(pertandinganId, nomorJuri, true, database)
  return composeLivePayload(pertandinganId, database)
}

/* ------------------------------------------------------------------------- */
/* Ganda events                                                               */
/* ------------------------------------------------------------------------- */

/**
 * `input-skor-ganda` — set one of the three ganda components.
 *
 * `no-state` (and any unknown selector) is a legacy no-op that still broadcasts
 * the fresh payload; kept so the frozen module can keep clicking through the
 * wizard.
 */
export async function inputSkorGanda(
  pertandinganId: number,
  nomorJuri: number,
  nilai: number,
  kategoriNilai: string,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri) || !Number.isFinite(nilai)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isGandaJuri(juri)) return null

  const component = GANDA_COMPONENT_BY_KATEGORI[kategoriNilai]
  if (!component) return composeLivePayload(pertandinganId, database)

  setSeniGandaNilai(pertandinganId, nomorJuri, component, Math.trunc(nilai), database)
  return composeLivePayload(pertandinganId, database)
}

/**
 * `input-skor-hukuman-ganda` — increment one of the seven positive counters.
 * Unknown keys are rejected (legacy wrote `NaN` -> JSON `null`, audit 04 B15).
 */
export async function inputSkorHukumanGanda(
  pertandinganId: number,
  nomorJuri: number,
  kategori: string,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isGandaJuri(juri)) return null
  if (!GANDA_HUKUMAN_KEY_SET.has(kategori)) return composeLivePayload(pertandinganId, database)

  incrementSeniGandaHukuman(pertandinganId, nomorJuri, kategori, database)
  return composeLivePayload(pertandinganId, database)
}

/** `hapus-skor-hukuman-ganda` — zero every ganda penalty counter of one juror. */
export async function hapusSkorHukumanGanda(
  pertandinganId: number,
  nomorJuri: number,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  if (!isValidJuriNo(nomorJuri)) return null
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  const juri = context.dewanJuri[String(nomorJuri)]
  if (!juri || !isGandaJuri(juri)) return null

  clearSeniGandaHukuman(pertandinganId, nomorJuri, database)
  return composeLivePayload(pertandinganId, database)
}

/* ------------------------------------------------------------------------- */
/* Publish — "Pengumuman Skor"                                                */
/* ------------------------------------------------------------------------- */

/**
 * `seni-pengumuman-skor` — compute, store and return the official result.
 *
 * - The formula is chosen from the **database** category (`jenis`), not the
 *   handshake `query.type` (audit 04 B17); `handshakeType` is accepted only for
 *   the {@link RealtimeServices} signature.
 * - Total = sum of the three middle juror totals (drop one max and one min,
 *   ties keep the lowest-numbered juror; no average/rounding).
 * - Stores the scalar in `pertandingan_seni.skor_akhir` *and* the full legacy
 *   `skor_akhir` subtree in `skor_akhir_detail`, stamps `tanggal_pertandingan`,
 *   and marks the performance `SELESAI` (legacy left it `BERJALAN`, audit 04
 *   B17/B22).
 * - Repeated publishes are idempotent: the same score rows always recompute the
 *   same total (only the timestamp moves).
 */
export async function seniPengumumanSkor(
  pertandinganId: number,
  handshakeType: string,
  database: Db = appDb(),
): Promise<DomainSeniPayload | null> {
  const context = liveContext(pertandinganId, database)
  if (!context) return null
  if (Object.keys(context.dewanJuri).length < SENI_JUROR_COUNT) return null

  const jenis = getTipeSeni(findKategoriSeni(context.match.kategori_id, database))
  const score = hitungSkorSeni(context.dewanJuri, jenis)

  // The handshake type must not steer the formula. Keep a diagnostic only.
  if (handshakeType && handshakeType !== jenis && process.env.NODE_ENV === 'development') {
    console.warn(
      `[seni] publish for match ${pertandinganId}: handshake type ${JSON.stringify(handshakeType)} ` +
        `ignored, category is ${jenis}`,
    )
  }

  database.transaction((tx) => {
    const txDb = tx as unknown as Db
    publishSeniScore(pertandinganId, { totalNilai: score.totalNilai, detail: score }, txDb)
    setPertandinganSeniStatus(pertandinganId, 'SELESAI', txDb)
  })

  return composeLivePayload(pertandinganId, database)
}

/* ------------------------------------------------------------------------- */
/* Live screen payloads (pool admin page and the four role screens)          */
/* ------------------------------------------------------------------------- */

function seniTournamentHeader(tournament: Tournament): SeniTournamentHeader {
  return {
    id: tournament.id,
    nama: tournament.nama,
    tempat: tournament.tempat,
    waktu: tournament.waktu,
    logo_1: tournament.logo_1,
    logo_2: tournament.logo_2,
  }
}

function projectKategori(row: KategoriSeni | null): SeniScheduleRow['kategori'] {
  if (!row) return null
  return { id: row.id, nama: row.nama, jenis: row.jenis }
}

function projectRelation(row: { id: number; nama: string | null } | null): { id: number; nama: string | null } | null {
  if (!row) return null
  return { id: row.id, nama: row.nama }
}

/** Project one schedule row into the shape the live screens render. */
export function projectSeniRow(row: DomainScheduleRow): SeniScheduleRow {
  return {
    id: row.id,
    nomor_pool: row.nomor_pool,
    nomor_penampil: row.nomor_penampil,
    tanggal_pertandingan: row.tanggal_pertandingan,
    skor_akhir: row.skor_akhir,
    kategori: projectKategori(row.kategori),
    pesilat: projectRelation(row.pesilat),
    kontingen: projectRelation(row.kontingen),
    status: { name: row.status.name, value: row.status.value },
  }
}

/** The performance, or 404 when it is missing or belongs to another tournament. */
export function requirePenampilanInTournament(database: Db, tournamentId: number, id: number): PertandinganSeni {
  const match = findPertandinganSeni(id, database)
  if (!match || match.tournament_id !== tournamentId) {
    throw new ApiError('NOT_FOUND', 'Penampilan tidak ditemukan.')
  }
  return match
}

/** Payload of the pool admin page `GET .../live/seni/pools/:nomor`. */
export function buildSeniPoolScreen(
  tournament: Tournament,
  nomorPool: string,
  page: { pertandinganList: DomainScheduleRow[]; pertandinganAktif: DomainScheduleRow | null },
  halamanList: readonly { name: string; label: string }[],
): SeniPoolScreen {
  return seniPoolScreenSchema.parse({
    role: 'admin',
    nomor_pool: nomorPool,
    tournament: seniTournamentHeader(tournament),
    halaman: halamanList.map((entry) => ({ name: entry.name, label: entry.label })),
    pertandinganList: page.pertandinganList.map(projectSeniRow),
    pertandinganAktif: page.pertandinganAktif ? projectSeniRow(page.pertandinganAktif) : null,
    currentUrl: `/turnamen/${tournament.id}/seni/pool/${nomorPool}`,
  })
}

/**
 * Payload of a role screen `GET .../live/seni/pools/:nomor/:halaman`.
 * `role` must already be whitelisted by the caller.
 */
export function buildSeniHalamanScreen(
  database: Db,
  tournament: Tournament,
  nomorPool: string,
  role: string,
  page: { pertandingan: DomainScheduleRow; tipe: TipeSeni },
  forPrinted: boolean,
): SeniHalamanScreen {
  const completePayload = composeLivePayload(page.pertandingan.id, database)
  // The public display must not receive unpublished judge cards in its loader.
  const initialPayload = role === 'display' && completePayload && !completePayload.skor_akhir
    ? { ...completePayload, dewanJuri: undefined }
    : completePayload

  return seniHalamanScreenSchema.parse({
    role,
    nomor_pool: nomorPool,
    tipe: page.tipe,
    pertandingan: projectSeniRow(page.pertandingan),
    tournament: seniTournamentHeader(tournament),
    forPrinted,
    initialPayload,
    currentUrl: `/turnamen/${tournament.id}/seni/pool/${nomorPool}/${role}`,
  })
}
