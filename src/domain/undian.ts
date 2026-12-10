/**
 * Draws (`undian`) — parity port of
 * `legacy/app/Services/UndianService.js` and the page/lock/export halves of
 * `legacy/app/Controllers/Http/UndianController.js`.
 *
 * ## Legacy behaviour reproduced
 *
 * - `POST /undian/undi` (`{kategori,type}`): Fisher–Yates (Durstenfeld) shuffle
 *   of the class athletes with `Math.random`, `findOrCreate` the draw row,
 *   `draw_count = draw_count ? draw_count + 1 : 1`, then `nomor_undian = i+1`
 *   in shuffled order (`UndianService.tanding/seni`).
 * - `GET /undian/lock` (`{id,tipe}`): mark the draw locked and redirect to the
 *   class page (`/undian/tanding?kelas=<id>` or `/undian/seni?kategori=<id>`).
 * - `GET /undian/tanding|seni`: the exact view locals incl. `is_locked`,
 *   `pesilatNamaList`, `jumlahPeserta`, `templateBagan` (raw setting text).
 * - `POST /undian/export`: `collectPesertaUndian` + `src/exports/xlsx.ts`,
 *   returning the legacy `{filename:"exported/…xlsx"}` JSON.
 * - `GET /file/download`: the hardened replacement for the legacy arbitrary
 *   file read (plan §6 deviation 1) — only `exported/<basename>` (xlsx/docx/pdf)
 *   and `public/uploads/<basename>` are servable by basename.
 *
 * ## Documented deviations
 *
 * 1. **Redraw replaces the draw atomically** (`replacePesertaUndian` deletes the
 *    old `peserta_undian` rows then inserts the new permutation) instead of
 *    renumbering rows in place. Legacy kept rows for athletes that had left the
 *    class, leaving stale draw numbers forever (audit 03 §1.5/§8.1.2). UI impact:
 *    a re-draw can no longer leave ghost athletes in the list. The already
 *    generated `kualifikasi` rows still belong to the previous draw — exactly
 *    the legacy redraw-after-generation hazard; we do not silently regenerate
 *    the bracket (the generate route guards on `jadwal_generated`).
 * 2. **A locked draw is not modified.** Legacy wrote `is_locked` but never read
 *    it (audit 03 §8.4.9); the frozen view already hides the "Undi"/"Kunci"
 *    buttons when locked, so honouring it changes no rendered page.
 * 3. `collectPesertaUndian` skips rows whose athlete no longer exists (the clean
 *    schema cascades those deletes, so this is defensive only) instead of
 *    throwing `findOrFail`.
 * 4. `/file/download` path sandbox (plan §6 deviation 1) — the arbitrary
 *    file-read is intentionally not reproduced.
 */
import { isAbsolute, join, normalize, sep } from 'node:path'
import { eq } from 'drizzle-orm'
import { config } from '../config'
import {
  loadKategoriSeniMap,
  loadKelasMap,
  loadKontingenMap,
  loadPesilatRelations,
  loadPesilatSeniRelations,
} from '../db/batch'
import { db as appDb, type Db } from '../db/client'
import {
  findKategoriSeni,
  findKelas,
  findTournament,
  findUndian,
  findUndianTanding,
  findUndianSeni,
  findOrCreateUndianSeni,
  findOrCreateUndianTanding,
  getSetting,
  listKategoriSeni,
  listKelas,
  listPesertaUndian,
  listPesilat,
  listPesilatSeni,
  replacePesertaUndian,
  setUndianLocked,
  updateUndian,
} from '../db/repos'
import { pesertaUndian as pesertaUndianTable } from '../db/schema'
import type { Kelas, KategoriSeni, PesertaUndian, Pesilat, PesilatSeni, Tournament, Undian } from '../db/schema'
import { writeBracketXlsx, type BracketXlsxResult } from '../exports/xlsx'
import { TEMPLATE_BAGAN_SETTING } from './bracket'

/* ------------------------------------------------------------------------- */
/* Errors                                                                     */
/* ------------------------------------------------------------------------- */

export type UndianErrorCode = 'NOT_FOUND' | 'KELAS_NOT_FOUND' | 'KATEGORI_NOT_FOUND' | 'INVALID_PARAMS'

export class UndianError extends Error {
  readonly code: UndianErrorCode

  constructor(code: UndianErrorCode, message: string) {
    super(message)
    this.name = 'UndianError'
    this.code = code
  }
}

/* ------------------------------------------------------------------------- */
/* Deterministic RNG (tests / reproducible draws)                             */
/* ------------------------------------------------------------------------- */

/** Injectable random source: returns a float in `[0, 1)`. */
export type Rng = () => number

/**
 * Mulberry32 — tiny deterministic PRNG for tests. The production draw uses
 * `Math.random` exactly like legacy; tests inject `createSeededRng(n)` so the
 * bracket matrix is reproducible.
 */
export function createSeededRng(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Durstenfeld / Fisher–Yates shuffle, in place, exactly like
 * `UndianService.js:106-114` (iterate from the end, swap with
 * `floor(rng() * (i + 1))`).
 */
export function shuffleArray<T>(array: T[], rng: Rng = Math.random): T[] {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const temp = array[i]!
    array[i] = array[j]!
    array[j] = temp
  }
  return array
}

/* ------------------------------------------------------------------------- */
/* Draw / redraw                                                              */
/* ------------------------------------------------------------------------- */

export interface DrawParams {
  /** `kelas.id` for tanding, `kategori_seni.id` for seni (legacy `kategori`). */
  kategori: string | number | null
  /** `"tanding"` selects the tanding path, anything else the seni path. */
  type: string | null
}

export interface DrawOptions {
  /** RNG injection; defaults to `Math.random` (legacy). */
  rng?: Rng
  database?: Db
}

export interface DrawResult {
  /** Legacy service return value (the controller ignored it and redirected). */
  success: true
}

/**
 * `UndianService.undi` — one random permutation, `nomor_undian = i+1`.
 * A locked draw is left untouched (deviation 2 in the header).
 */
export function drawUndian(
  params: DrawParams,
  tournament: Pick<Tournament, 'id'>,
  options: DrawOptions = {},
): DrawResult {
  const database = options.database ?? appDb()
  const rng = options.rng ?? Math.random
  const kategori = params.kategori
  if (kategori === null || kategori === undefined || kategori === '') {
    throw new UndianError('INVALID_PARAMS', 'undian.undi requires a kategori/kelas id')
  }

  if (params.type === 'tanding') {
    drawTanding(kategori, tournament.id, rng, database)
  } else {
    drawSeni(kategori, tournament.id, rng, database)
  }

  return { success: true }
}

function drawTanding(
  kategori: string | number,
  tournamentId: number,
  rng: Rng,
  database: Db,
): void {
  const kelasId = Number(kategori)
  const kelas = Number.isFinite(kelasId) ? findKelas(kelasId, database) : undefined
  if (!kelas) throw new UndianError('KELAS_NOT_FOUND', `kelas ${String(kategori)} not found`)

  const pesilatList = shuffleArray(
    listPesilat({ tournamentId, kelasId: kelas.id }, database),
    rng,
  )

  const undian = findOrCreateUndianTanding(tournamentId, kelas.id, database)
  if (undian.is_locked) return

  updateUndian(
    undian.id,
    {
      type: 'tanding',
      draw_count: undian.draw_count ? undian.draw_count + 1 : 1,
    },
    database,
  )

  // Deviation 1: replace the permutation atomically (no stale peserta rows).
  replacePesertaUndian(
    undian.id,
    pesilatList.map((pesilat, index) => ({
      pesilat_id: pesilat.id,
      nomor_undian: index + 1,
    })),
    database,
  )
}

function drawSeni(
  kategori: string | number,
  tournamentId: number,
  rng: Rng,
  database: Db,
): void {
  const kategoriId = Number(kategori)
  const kategoriSeni = Number.isFinite(kategoriId)
    ? findKategoriSeni(kategoriId, database)
    : undefined
  if (!kategoriSeni) {
    throw new UndianError('KATEGORI_NOT_FOUND', `kategori seni ${String(kategori)} not found`)
  }

  const pesilatList = shuffleArray(
    listPesilatSeni({ tournamentId, kategoriSeniId: kategoriSeni.id }, database),
    rng,
  )

  const undian = findOrCreateUndianSeni(tournamentId, kategoriSeni.id, database)
  if (undian.is_locked) return

  updateUndian(
    undian.id,
    {
      type: 'seni',
      draw_count: undian.draw_count ? undian.draw_count + 1 : 1,
    },
    database,
  )

  replacePesertaUndian(
    undian.id,
    pesilatList.map((pesilat, index) => ({
      pesilat_seni_id: pesilat.id,
      nomor_undian: index + 1,
    })),
    database,
  )
}

/** `UndianController.kunciUndian` — lock + the redirect id the handler needs. */
export function lockUndian(id: number, database: Db = appDb()): Undian {
  const undian = findUndian(id, database)
  if (!undian) throw new UndianError('NOT_FOUND', `undian ${id} not found`)
  return setUndianLocked(undian.id, true, database) ?? undian
}

/* ------------------------------------------------------------------------- */
/* Page locals                                                                */
/* ------------------------------------------------------------------------- */

/** `PesilatService.getPesilatTanding` shape used by the draw table. */
export interface DrawPesilatRow extends Pesilat {
  kelas: Kelas | null
  kontingen: { id: number; created_at: string | null; updated_at: string | null; nama: string; tournament_id: number | null } | null
  /** Draw number or `'-'` when the athlete has no slot (legacy view fallback). */
  nomor_undian?: number | '-'
}

export interface UndianTandingPage {
  kelasList: Kelas[]
  kelas?: string | null
  pesilatList?: DrawPesilatRow[]
  undian?: Undian | null
  pesilatNamaList?: string[]
  jumlahPeserta?: number
  templateBagan?: string | null
}

export interface UndianSeniPage {
  kategoriSeniList: KategoriSeni[]
  kategori?: string | null
  pesilatList?: PesilatSeniRow[]
  undian?: Undian | null
  pesilatNamaList?: string[]
  jumlahPeserta?: number
  templateBagan?: string | null
}

export interface PesilatSeniRow extends PesilatSeni {
  kategoriSeni: KategoriSeni | null
  kontingen: { id: number; created_at: string | null; updated_at: string | null; nama: string; tournament_id: number | null } | null
  nomor_undian?: number | '-'
}

function asId(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * `UndianController.tanding` locals.
 *
 * - no `kelas` query -> `{kelasList}` only (the legacy first-render branch);
 * - class selected but without a draw -> `{kelasList, kelas, pesilatList,
 *   undian:null, pesilatNamaList, jumlahPeserta}` and no `templateBagan`;
 * - draw present -> additionally `templateBagan` (raw `settings` text) and a
 *   `nomor_undian` per athlete (`'-'` when missing).
 */
export function getUndianTandingPage(
  tournamentId: number,
  kelasQuery: string | number | null | undefined,
  database: Db = appDb(),
): UndianTandingPage {
  const kelasList = listKelas(tournamentId, database)
  if (kelasQuery === null || kelasQuery === undefined || kelasQuery === '') {
    return { kelasList }
  }

  const kelasId = asId(kelasQuery)
  const pesilatRows = kelasId === null ? [] : listPesilat({ tournamentId, kelasId }, database)
  // Batched relations (the legacy `getPesilatTandingList` issued 2 queries per
  // athlete: kelas + kontingen).
  const kelasMap = loadKelasMap(pesilatRows.map((pesilat) => pesilat.kelas_id), database)
  const kontingenMap = loadKontingenMap(
    pesilatRows
      .map((pesilat) => pesilat.kontingen_id)
      .filter((id): id is number => id !== null),
    database,
  )
  const pesilatList: DrawPesilatRow[] = pesilatRows.map((pesilat) => ({
    ...pesilat,
    kelas: kelasMap.get(pesilat.kelas_id) ?? null,
    kontingen: pesilat.kontingen_id === null ? null : kontingenMap.get(pesilat.kontingen_id) ?? null,
  }))

  const undian = kelasId === null ? undefined : findUndianTanding(tournamentId, kelasId, database)
  const pesilatNamaList = pesilatList.map((pesilat) => pesilat.nama)
  const page: UndianTandingPage = {
    kelasList,
    kelas: String(kelasQuery),
    pesilatList,
    undian: undian ?? null,
    pesilatNamaList,
    jumlahPeserta: pesilatList.length,
  }

  if (!undian) return page

  const pesertaMap: Record<string, number> = {}
  for (const peserta of listPesertaUndian(undian.id, database)) {
    if (peserta.pesilat_id !== null) pesertaMap[String(peserta.pesilat_id)] = peserta.nomor_undian
  }
  for (const pesilat of pesilatList) {
    const nomor = pesertaMap[String(pesilat.id)]
    pesilat.nomor_undian = nomor ? nomor : '-'
  }
  page.templateBagan = getSetting(TEMPLATE_BAGAN_SETTING, database)
  return page
}

/** `UndianController.seni` locals — same branches as the tanding page. */
export function getUndianSeniPage(
  tournamentId: number,
  kategoriQuery: string | number | null | undefined,
  database: Db = appDb(),
): UndianSeniPage {
  const kategoriSeniList = listKategoriSeni(tournamentId, database)
  if (kategoriQuery === null || kategoriQuery === undefined || kategoriQuery === '') {
    return { kategoriSeniList }
  }

  const kategoriId = asId(kategoriQuery)
  const pesilatRows = kategoriId === null ? [] : listPesilatSeni({ tournamentId, kategoriSeniId: kategoriId }, database)
  const kategoriMap = loadKategoriSeniMap(
    pesilatRows.map((pesilat) => pesilat.kategori_seni_id),
    database,
  )
  const kontingenMap = loadKontingenMap(
    pesilatRows.map((pesilat) => pesilat.kontingen_id),
    database,
  )
  const pesilatList: PesilatSeniRow[] = pesilatRows.map((pesilat) => ({
    ...pesilat,
    kategoriSeni: kategoriMap.get(pesilat.kategori_seni_id) ?? null,
    kontingen: kontingenMap.get(pesilat.kontingen_id) ?? null,
  }))

  const undian =
    kategoriId === null ? undefined : findUndianSeni(tournamentId, kategoriId, database)
  const pesilatNamaList = pesilatList.map((pesilat) => pesilat.nama ?? '')
  const page: UndianSeniPage = {
    kategoriSeniList,
    kategori: String(kategoriQuery),
    pesilatList,
    undian: undian ?? null,
    pesilatNamaList,
    jumlahPeserta: pesilatList.length,
  }

  if (!undian) return page

  const pesertaMap: Record<string, number> = {}
  for (const peserta of listPesertaUndian(undian.id, database)) {
    if (peserta.pesilat_seni_id !== null) {
      pesertaMap[String(peserta.pesilat_seni_id)] = peserta.nomor_undian
    }
  }
  for (const pesilat of pesilatList) {
    const nomor = pesertaMap[String(pesilat.id)]
    pesilat.nomor_undian = nomor ? nomor : '-'
  }
  page.templateBagan = getSetting(TEMPLATE_BAGAN_SETTING, database)
  return page
}

/* ------------------------------------------------------------------------- */
/* `collectPesertaUndian` (xlsx export + bracket-info)                        */
/* ------------------------------------------------------------------------- */

/**
 * Legacy `UndianService.collectPesertaUndian` row shape:
 * `{pesilat_id, nomor_undian, nama, kontingen}` where `kontingen` is the
 * **name** string. For a seni draw, `pesilat_id` intentionally carries the
 * `pesilat_seni` id (legacy naming quirk; the xlsx/bracket code only reads
 * `nama`/`kontingen`/`nomor_undian`).
 */
export interface CollectedPeserta {
  pesilat_id: number
  nomor_undian: number
  nama: string
  kontingen: string | null
}

export function collectPesertaUndian(
  undianId: number,
  database: Db = appDb(),
): CollectedPeserta[] {
  const undian = findUndian(undianId, database)
  if (!undian) throw new UndianError('NOT_FOUND', `undian ${undianId} not found`)

  const collected: CollectedPeserta[] = []
  // Legacy `PesertaUndian.query().where({undian_id}).fetch()` had no ORDER BY:
  // SQLite returns insertion (rowid) order, which is observable in
  // `GET /pertandingan/bracket-info` and must be reproduced.
  const pesertaRows: PesertaUndian[] = database
    .select()
    .from(pesertaUndianTable)
    .where(eq(pesertaUndianTable.undian_id, undian.id))
    .all()

  // Batched participant relations (was 4 statements per draw entry: pesilat +
  // kelas + kontingen + a second kontingen lookup for the name).
  if (undian.type === 'tanding') {
    const { rows } = loadPesilatRelations(
      pesertaRows.map((peserta) => peserta.pesilat_id).filter((id): id is number => id !== null),
      database,
    )
    for (const peserta of pesertaRows) {
      if (peserta.pesilat_id === null) continue
      const pesilat = rows.get(peserta.pesilat_id)
      if (!pesilat) continue
      collected.push({
        pesilat_id: pesilat.id,
        nomor_undian: peserta.nomor_undian,
        nama: pesilat.nama,
        kontingen: pesilat.kontingen?.nama ?? null,
      })
    }
    return collected
  }

  const seniRows = loadPesilatSeniRelations(
    pesertaRows.map((peserta) => peserta.pesilat_seni_id).filter((id): id is number => id !== null),
    database,
  )
  for (const peserta of pesertaRows) {
    if (peserta.pesilat_seni_id === null) continue
    const pesilat = seniRows.get(peserta.pesilat_seni_id)
    if (!pesilat) continue
    collected.push({
      pesilat_id: pesilat.pesilat.id,
      nomor_undian: peserta.nomor_undian,
      nama: pesilat.pesilat.nama ?? '',
      kontingen: pesilat.kontingen?.nama ?? null,
    })
  }
  return collected
}

/* ------------------------------------------------------------------------- */
/* XLSX export                                                                */
/* ------------------------------------------------------------------------- */

export interface UndianExport extends BracketXlsxResult {
  undian: Undian
  kelas: Kelas
  tournament: Tournament
}

/**
 * `UndianController.exportExcel` — build the legacy-named workbook in
 * `config.paths.exported` and return its legacy relative path
 * (`exported/Bagan-<turnamen>-<kelas>-<YYYYMMDDHHmmss>.xlsx`).
 */
export async function exportUndianXlsx(
  undianId: number,
  database: Db = appDb(),
  options: { now?: Date; exportedDir?: string } = {},
): Promise<UndianExport> {
  const undian = findUndian(undianId, database)
  if (!undian) throw new UndianError('NOT_FOUND', `undian ${undianId} not found`)
  const kelas = undian.kelas_id === null ? undefined : findKelas(undian.kelas_id, database)
  if (!kelas) {
    // Legacy dereferenced `kelas.nama` and crashed for a seni/nonexistent class.
    throw new UndianError('KELAS_NOT_FOUND', `undian ${undianId} has no tanding kelas`)
  }
  const tournament = findTournament(undian.tournament_id, database)
  if (!tournament) {
    throw new UndianError('NOT_FOUND', `tournament ${undian.tournament_id} not found`)
  }

  const pesertaUndian = collectPesertaUndian(undian.id, database)
  const result = await writeBracketXlsx(
    {
      tournamentNama: tournament.nama,
      kelasNama: kelas.nama,
      pesertaUndian: pesertaUndian.map((peserta) => ({
        nomor_undian: peserta.nomor_undian,
        nama: peserta.nama,
        kontingen: peserta.kontingen ?? '',
      })),
    },
    {
      now: options.now,
      exportedDir: options.exportedDir,
    },
  )

  return { ...result, undian, kelas, tournament }
}

/* ------------------------------------------------------------------------- */
/* `/file/download` hardening (plan §6 deviation 1)                           */
/* ------------------------------------------------------------------------- */

/** Extensions the legacy export flow can produce. */
export const DOWNLOAD_EXPORT_EXTENSIONS = ['.xlsx', '.docx', '.pdf'] as const

/**
 * Resolve a user-supplied `filename` query value to an absolute path inside the
 * two allowed roots, or `null`.
 *
 * Allowed forms (basename only — no subdirectories, no traversal):
 *   - `exported/<name>.(xlsx|docx|pdf)`
 *   - `public/uploads/<name>`
 *
 * Everything else (`.env`, `database/digisilat.sqlite`, `../../etc/passwd`,
 * absolute paths, encoded separators, NUL bytes) is rejected. The legacy
 * controller passed the value straight to `response.attachment()` (arbitrary
 * file read); that hole is deliberately not reproduced.
 */
export function resolveDownloadTarget(
  filename: string | null | undefined,
  roots: { exportedDir?: string; uploadsDir?: string } = {},
): string | null {
  if (!filename) return null
  if (filename.includes('\0')) return null

  const exportedDir = roots.exportedDir ?? config.paths.exported
  const uploadsDir = roots.uploadsDir ?? config.paths.uploads

  // Accept the DB-style `/uploads/<name>` form too: a leading slash is not a
  // path escape, it is how `tournament.logo_1` stores the URL.
  const value = filename.startsWith('/') ? filename.slice(1) : filename
  const slash = value.indexOf('/')
  if (slash <= 0) {
    // A bare basename is not addressable: the legacy contract includes the
    // folder ("exported/…"), and guessing roots would widen the allow-list.
    return null
  }
  let prefix = value.slice(0, slash).toLowerCase()
  let rest = value.slice(slash + 1)

  let root: string
  if (prefix === 'exported') {
    root = exportedDir
  } else if (prefix === 'uploads') {
    root = uploadsDir
  } else if (prefix === 'public' && rest.toLowerCase().startsWith('uploads/')) {
    prefix = 'uploads'
    rest = rest.slice('uploads/'.length)
    root = uploadsDir
  } else {
    return null
  }

  const target = rest
  if (!target || target.includes('/') || target.includes('\\')) return null
  // `basename` only: reject `.`/`..` and any path-normalisation escape.
  if (target === '.' || target === '..') return null
  const base = normalize(target)
  if (base !== target || base.startsWith('..') || isAbsolute(base)) return null
  if (base.split(sep).length !== 1) return null

  if (prefix === 'exported') {
    const lower = base.toLowerCase()
    if (!DOWNLOAD_EXPORT_EXTENSIONS.some((extension) => lower.endsWith(extension))) return null
  }

  return join(root, base)
}

/** `FileController.download` basename (`Content-Disposition` filename). */
export function downloadBasename(target: string): string {
  const parts = target.split(/[\\/]/)
  return parts[parts.length - 1] ?? target
}
