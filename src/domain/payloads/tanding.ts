/**
 * Tanding (`data-pertandingan`) payload composer — the compatibility cornerstone.
 *
 * The legacy UI/socket clients read this JSON **field-for-field**; it is a
 * frozen public contract (rewrite plan §3.9, audit 03 §7). The rewrite no longer
 * reads the stale `data_pertandingan` blob: every call rebuilds the document
 * from normalised rows exactly like `TandingService.getPertandinganData`
 * (audit 02 §6.5) did on read:
 *
 *   - participants are re-derived (`KUALIFIKASI` → kualifikasi pesilat ids,
 *     `ELIMINASI` → recursive feeder winners) and snapshotted with their full
 *     `kelas` + `kontingen` rows;
 *   - `pemenang` is the DB value when set, else the legacy sentinel `"-"`;
 *   - `dewanJuri` is an object keyed by the **strings** `"1"`…`"5"` with the
 *     normalised `penilaian` entries in insertion order;
 *   - `nilaiString` keeps its number|string union and is *omitted* when the
 *     legacy entry had no such key (real capture quirk);
 *   - `skor_merah`/`skor_biru` are included only when truthy — a legacy
 *     truthiness bug that the frozen payload still exposes for 0-0 results;
 *   - `alasan_kemenangan` is the raw label legacy stored (`"Menang Teknk"`),
 *     while the DB also keeps a canonical enum column.
 *
 * Captured reference: `fixtures/legacy/services/tanding-pertandingan-data-13.json`
 * (and `fixtures/legacy/socket/tanding-get-data.json` for the pre-mutation
 * state). See `tests/db/payloads.test.ts` for the parity assertion.
 */
import type { Db } from '../../db/client'
import { db as appDb } from '../../db/client'
import { findKelas, findPertandingan, listTandingPenilaian, pesertaPertandingan } from '../../db/repos'
import type { Pertandingan, TandingPenilaian } from '../../db/schema'
import { kelasSnapshot, kontingenSnapshot, pesilatSnapshot } from '../../db/snapshots'
import type { KelasSnapshot, KontingenSnapshot, PesilatSnapshot } from '../../db/snapshots'

/**
 * Relation snapshots live in `src/db/snapshots.ts` because the recap service
 * (`getRekapJuara`) embeds the identical `pesilat` shape. Re-exported here for
 * the payload-facing consumers.
 */
export { kelasSnapshot, kontingenSnapshot, pesilatSnapshot }
export type { KelasSnapshot, KontingenSnapshot, PesilatSnapshot }

/* ------------------------------------------------------------------------- */
/* Payload types (legacy field names / unions)                                */
/* ------------------------------------------------------------------------- */

export interface NilaiPayload {
  sudut: 'merah' | 'biru'
  ronde: number
  /** Omitted in some captured entries (socket input-skor sent {sudut,nilai,ronde}). */
  indikator?: '+' | '-'
  nilai: number
  /** Legacy union: a bare number or a combo string such as `"1+3"`. */
  nilaiString?: number | string
}


export interface DewanJuriEntry {
  nama: string
  nomorJuri: number
  penilaian: NilaiPayload[]
}

export interface TandingPayload {
  id: number
  ronde: number
  /** Legacy may embed the `{isBye:true}` sentinel for a bracket bye. */
  merah: PesilatSnapshot | { isBye: true } | null
  biru: PesilatSnapshot | { isBye: true } | null
  kelas: KelasSnapshot | null
  pemenang: 'MERAH' | 'BIRU' | '-'
  dewanJuri: Record<string, DewanJuriEntry>
  nomor_partai: string | null
  alasan_kemenangan?: string
  skor_merah?: number
  skor_biru?: number
  updated_at?: string
  hasil_seri?: unknown
}

/* ------------------------------------------------------------------------- */
/* Score rows -> `penilaian` arrays                                           */
/* ------------------------------------------------------------------------- */

function nilaiPayload(row: TandingPenilaian): NilaiPayload {
  const entry: NilaiPayload = {
    sudut: row.sudut,
    ronde: row.ronde,
    nilai: row.nilai,
  }
  if (row.indikator !== null && row.indikator !== undefined) entry.indikator = row.indikator
  // `nilaiString` is the JSON-encoded original scalar; NULL means the legacy
  // entry genuinely had no key (socket `input-skor` omits it) ⇒ omit it here.
  if (row.nilai_string !== null && row.nilai_string !== undefined) {
    try {
      entry.nilaiString = JSON.parse(row.nilai_string) as number | string
    } catch {
      entry.nilaiString = row.nilai_string
    }
  }
  return entry
}

/** Group score rows → the legacy `dewanJuri` object (`"1"`..`"5"`). */
export function buildDewanJuri(
  rows: TandingPenilaian[],
  judges: number = 5,
): Record<string, DewanJuriEntry> {
  const out: Record<string, DewanJuriEntry> = {}
  for (let juri = 1; juri <= judges; juri++) {
    out[String(juri)] = {
      nama: '',
      nomorJuri: juri,
      penilaian: rows.filter((row) => row.juri_no === juri).map(nilaiPayload),
    }
  }
  return out
}

/* ------------------------------------------------------------------------- */
/* Composer                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * Compose the legacy `data-pertandingan` document for a match.
 * Returns `null` when the match does not exist (legacy `getPertandinganData`
 * returned `undefined`; `null` is the JSON-safe equivalent).
 */
export function tandingPayload(pertandinganId: number, database: Db = appDb()): TandingPayload | null {
  const match = findPertandingan(pertandinganId, database)
  if (!match) return null
  return tandingPayloadForMatch(match, database)
}

/** Compose from an already-loaded match row (avoids a repeat SELECT). */
export function tandingPayloadForMatch(match: Pertandingan, database: Db = appDb()): TandingPayload {
  const participants = pesertaPertandingan(match, database)
  const kelasRow = findKelas(match.kelas_id, database)
  const rows = listTandingPenilaian(match.id, undefined, database)

  const snapshot = (peserta: typeof participants.merah) => {
    if (!peserta) return null
    if ('isBye' in peserta) return { isBye: true } as const
    return pesilatSnapshot(peserta, database)
  }
  const payload: TandingPayload = {
    id: match.id,
    ronde: match.skor_ronde,
    merah: snapshot(participants.merah),
    biru: snapshot(participants.biru),
    kelas: kelasSnapshot(kelasRow),
    // Frozen quirk: the template carried `"-"`; the DB value replaces it only
    // when truthy (`if (dataPertandingan.pemenang)`).
    pemenang: (match.pemenang ?? '-') as TandingPayload['pemenang'],
    dewanJuri: buildDewanJuri(rows),
    nomor_partai: match.nomor_partai,
  }

  // Insertion order mirrors `TandingService.getPertandinganData` (audit 02 §6.5).
  if (match.alasan_kemenangan_label) payload.alasan_kemenangan = match.alasan_kemenangan_label
  // Legacy truthiness: 0 is OMITTED (audit 03 §8.3.7) — preserved on purpose.
  if (match.skor_merah) payload.skor_merah = match.skor_merah
  if (match.skor_biru) payload.skor_biru = match.skor_biru
  if (match.updated_at) payload.updated_at = match.updated_at
  if (match.hasil_seri !== null && match.hasil_seri !== undefined) {
    try {
      payload.hasil_seri = JSON.parse(match.hasil_seri)
    } catch {
      payload.hasil_seri = match.hasil_seri
    }
  }
  return payload
}

/** Alias matching the legacy service-method name (`getPertandinganData`). */
export const getTandingPertandinganData = tandingPayload
/** Descriptive alias used by the rewrite plan / payload registry. */
export const composeTandingPayload = tandingPayload

/**
 * Convenience wrapper used by read screens that showed the class name from the
 * nested `kelas` object (the legacy views did `pertandingan.kelas.nama`).
 */
export function tandingKelasName(pertandinganId: number, database: Db = appDb()): string | null {
  const match = findPertandingan(pertandinganId, database)
  if (!match) return null
  return findKelas(match.kelas_id, database)?.nama ?? null
}
