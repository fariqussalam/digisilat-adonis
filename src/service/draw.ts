/**
 * Draws (`undian`): shuffle the athletes of one class or seni category and
 * number them, lock, page locals for the draw screens, the xlsx export and the
 * `/file/download` path check.
 *
 * Choices that differ from the old app:
 * - A redraw replaces the old draw rows, so no athlete is left behind from an
 *   earlier draw. A redraw is refused once the schedule is generated.
 * - A locked draw is not redrawn.
 * - `/file/download` only serves `exported/<basename>` (xlsx, docx, pdf). The old
 *   arbitrary file read is not kept.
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
import { BracketExportError, writeBracketXlsx, type BracketXlsxResult } from '../exports/xlsx'
import { ApiError } from '../modules/errors'
import {
  undianSeniPageSchema,
  undianTandingPageSchema,
  type DrawBody,
  type UndianResource,
  type UndianSeniPage as UndianSeniScreen,
  type UndianTandingPage as UndianTandingScreen,
  type UndianTournament,
} from '../../shared/undian'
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
 * `Math.random`; tests inject `createSeededRng(n)` so the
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
  /** `kelas.id` for tanding, `kategori_seni.id` for seni. */
  kategori: string | number | null
  /** `"tanding"` selects the tanding path, anything else the seni path. */
  type: string | null
}

export interface DrawOptions {
  /** RNG injection; defaults to `Math.random`. */
  rng?: Rng
  database?: Db
}

export interface DrawResult {
  /** Success flag; the route redirects on its own. */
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
  /** Draw number, or `'-'` when the athlete has no slot. */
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
 * - no `kelas` query -> `{kelasList}` only;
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
  // Batched relations (one query per relation, not per athlete).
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
 * Row shape for the xlsx and the bracket: `{pesilat_id, nomor_undian, nama,
 * kontingen}` where `kontingen` is the **name** string. For a seni draw,
 * `pesilat_id` carries the `pesilat_seni` id (the xlsx and bracket code only
 * read `nama`, `kontingen` and `nomor_undian`).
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
  // No ORDER BY on purpose: SQLite returns insertion (rowid) order, which the
  // bracket-info output depends on.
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
 * Build the bracket workbook in `config.paths.exported` and return its relative
 * path (`exported/Bagan-<turnamen>-<kelas>-<YYYYMMDDHHmmss>.xlsx`).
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
    // A seni or missing class has no kelas name to print.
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

/** Extensions the export can produce. */
export const DOWNLOAD_EXPORT_EXTENSIONS = ['.xlsx', '.docx', '.pdf'] as const

/**
 * Resolve a user-supplied `filename` query value to an absolute path inside the
 * two allowed roots, or `null`.
 *
 * Allowed forms (basename only — no subdirectories, no traversal):
 *   - `exported/<name>.(xlsx|docx|pdf)`
 *
 * Everything else (`.env`, `database/digisilat.sqlite`, `../../etc/passwd`,
 * absolute paths, encoded separators, NUL bytes) is rejected, so the download
 * cannot read arbitrary files.
 */
export function resolveDownloadTarget(
  filename: string | null | undefined,
  roots: { exportedDir?: string } = {},
): string | null {
  if (!filename) return null
  if (filename.includes('\0')) return null

  const exportedDir = roots.exportedDir ?? config.paths.exported
  const value = filename.startsWith('/') ? filename.slice(1) : filename
  const slash = value.indexOf('/')
  if (slash <= 0) {
    // A bare basename is not addressable: the path must include the folder
    // ("exported/…"), and guessing roots would widen the allow-list.
    return null
  }
  let prefix = value.slice(0, slash).toLowerCase()
  let rest = value.slice(slash + 1)

  let root: string
  if (prefix === 'exported') {
    root = exportedDir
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

/* ------------------------------------------------------------------------- */
/* Undian resource API (`/turnamen/:tid/draws/*`)                             */
/* ------------------------------------------------------------------------- */

/*
 * Every function takes the tournament the URL names. The HTTP preconditions
 * live here: the class/category must belong to that tournament, and a draw
 * must belong to it before it is locked or exported (so ids cannot cross
 * tournaments).
 */

function undianTournament(tournament: Tournament): UndianTournament {
  return { id: tournament.id, nama: tournament.nama }
}

function relationRef(row: { id: number; nama: string } | null): { id: number; nama: string } | null {
  return row === null ? null : { id: row.id, nama: row.nama }
}

function projectUndian(row: Undian | null | undefined): UndianTandingScreen['undian'] {
  if (!row) return row === null ? null : undefined
  return {
    id: row.id,
    type: row.type,
    tournament_id: row.tournament_id,
    kelas_id: row.kelas_id,
    kategori_seni_id: row.kategori_seni_id,
    draw_count: row.draw_count,
    is_locked: row.is_locked,
  }
}

/**
 * `GET /draws/tanding?kelas=`. Every optional field is copied only when the
 * domain set it, so the React screen can tell "no class selected" (missing
 * `pesilatList`) from "class selected, zero athletes" (`pesilatList: []`).
 */
export function undianTandingScreen(
  database: Db,
  tournament: Tournament,
  kelasQuery: string | null,
): UndianTandingScreen {
  const page = getUndianTandingPage(tournament.id, kelasQuery, database)

  return undianTandingPageSchema.parse({
    tournament: undianTournament(tournament),
    kelasList: page.kelasList.map((kelas) => ({ id: kelas.id, nama: kelas.nama })),
    ...(page.kelas !== undefined ? { kelas: page.kelas } : {}),
    ...(page.pesilatList !== undefined
      ? {
          pesilatList: page.pesilatList.map((pesilat) => ({
            id: pesilat.id,
            nama: pesilat.nama,
            nomor_undian: pesilat.nomor_undian ?? '-',
            kelas: relationRef(pesilat.kelas),
            kontingen: relationRef(pesilat.kontingen),
          })),
        }
      : {}),
    ...(page.undian !== undefined ? { undian: projectUndian(page.undian) } : {}),
    ...(page.pesilatNamaList !== undefined ? { pesilatNamaList: page.pesilatNamaList } : {}),
    ...(page.jumlahPeserta !== undefined ? { jumlahPeserta: page.jumlahPeserta } : {}),
    ...(page.templateBagan !== undefined ? { templateBagan: page.templateBagan } : {}),
  })
}

/** `GET /draws/seni?kategori=`: same branches as the tanding screen. */
export function undianSeniScreen(
  database: Db,
  tournament: Tournament,
  kategoriQuery: string | null,
): UndianSeniScreen {
  const page = getUndianSeniPage(tournament.id, kategoriQuery, database)

  return undianSeniPageSchema.parse({
    tournament: undianTournament(tournament),
    kategoriSeniList: page.kategoriSeniList.map((kategori) => ({
      id: kategori.id,
      nama: kategori.nama,
      jenis: kategori.jenis,
    })),
    ...(page.kategori !== undefined ? { kategori: page.kategori } : {}),
    ...(page.pesilatList !== undefined
      ? {
          pesilatList: page.pesilatList.map((pesilat) => ({
            id: pesilat.id,
            nama: pesilat.nama,
            nomor_undian: pesilat.nomor_undian ?? '-',
            kategoriSeni: pesilat.kategoriSeni
              ? {
                  id: pesilat.kategoriSeni.id,
                  nama: pesilat.kategoriSeni.nama,
                  jenis: pesilat.kategoriSeni.jenis,
                }
              : null,
            kontingen: relationRef(pesilat.kontingen),
          })),
        }
      : {}),
    ...(page.undian !== undefined ? { undian: projectUndian(page.undian) } : {}),
    ...(page.pesilatNamaList !== undefined ? { pesilatNamaList: page.pesilatNamaList } : {}),
    ...(page.jumlahPeserta !== undefined ? { jumlahPeserta: page.jumlahPeserta } : {}),
    ...(page.templateBagan !== undefined ? { templateBagan: page.templateBagan } : {}),
  })
}

/** `POST /draws`: randomise one class/category (redraw) and return its undian row. */
export function runDraw(database: Db, tournament: Tournament, body: DrawBody): UndianResource {
  if (
    (body.type === 'tanding' && tournament.jadwal_generated) ||
    (body.type === 'seni' && tournament.jadwal_seni_generated)
  ) {
    throw new ApiError('CONFLICT', 'Jadwal sudah dibuat. Undian tidak dapat diubah.')
  }

  if (body.type === 'tanding') {
    const kelas = findKelas(body.kategori_id, database)
    if (!kelas || kelas.tournament_id !== tournament.id) {
      throw validationError('kategori_id', 'Kelas tidak ditemukan pada turnamen ini.')
    }
  } else {
    const kategori = findKategoriSeni(body.kategori_id, database)
    if (!kategori || kategori.tournament_id !== tournament.id) {
      throw validationError('kategori_id', 'Kategori seni tidak ditemukan pada turnamen ini.')
    }
  }

  const existing = body.type === 'tanding'
    ? findUndianTanding(tournament.id, body.kategori_id, database)
    : findUndianSeni(tournament.id, body.kategori_id, database)
  if (existing?.is_locked) throw new ApiError('CONFLICT', 'Undian Dikunci')

  try {
    drawUndian({ kategori: body.kategori_id, type: body.type }, tournament, { database })
  } catch (error) {
    throw mapUndianError(error)
  }

  const undian =
    body.type === 'tanding'
      ? findUndianTanding(tournament.id, body.kategori_id, database)
      : findUndianSeni(tournament.id, body.kategori_id, database)
  if (!undian) throw new ApiError('INTERNAL', 'Undian tidak tersimpan.')
  return toResource(undian)
}

/** `POST /draws/:id/lock`: lock the draw and return it (idempotent). */
export function lockDraw(database: Db, tournament: Tournament, id: number): UndianResource {
  const undian = requireOwnedUndian(database, id, tournament.id)
  try {
    return toResource(lockUndian(undian.id, database))
  } catch (error) {
    throw mapUndianError(error)
  }
}

/**
 * `POST /draws/:id/export`: write the bracket workbook and return its path.
 * `filename: null` (an empty 200) when the class' bracket sheet is missing.
 */
export async function exportDrawFile(
  database: Db,
  tournament: Tournament,
  id: number,
): Promise<{ filename: string | null }> {
  const undian = requireOwnedUndian(database, id, tournament.id)
  try {
    const result = await exportUndianXlsx(undian.id, database)
    return { filename: result.relativePath }
  } catch (error) {
    if (error instanceof BracketExportError && error.code === 'NO_BRACKET_SHEET') {
      return { filename: null }
    }
    throw mapUndianError(error)
  }
}

function requireOwnedUndian(database: Db, id: number, tournamentId: number) {
  const undian = findUndian(id, database)
  if (!undian || undian.tournament_id !== tournamentId) {
    throw new ApiError('NOT_FOUND', 'Undian tidak ditemukan.')
  }
  return undian
}

function toResource(undian: {
  id: number
  type: 'tanding' | 'seni'
  kelas_id: number | null
  kategori_seni_id: number | null
  is_locked: number
}): UndianResource {
  return {
    id: undian.id,
    type: undian.type,
    kelas_id: undian.kelas_id ?? null,
    kategori_seni_id: undian.kategori_seni_id ?? null,
    is_locked: undian.is_locked,
  }
}

function validationError(field: string, message: string): ApiError {
  return new ApiError('VALIDATION', 'Data permintaan tidak valid.', 422, { [field]: [message] })
}

function mapUndianError(error: unknown): unknown {
  if (error instanceof UndianError) {
    if (error.code === 'NOT_FOUND' || error.code === 'KELAS_NOT_FOUND') {
      return new ApiError('NOT_FOUND', 'Kelas atau kategori undian tidak ditemukan.')
    }
    return new ApiError('VALIDATION', error.message)
  }
  if (error instanceof BracketExportError) {
    return new ApiError('VALIDATION', error.message)
  }
  return error
}
