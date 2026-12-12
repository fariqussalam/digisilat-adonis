/**
 * Jadwal screen loaders — the data behind `/pertandingan/jadwal/tanding`,
 * `/pertandingan/jadwal/seni` and `/pertandingan/lihat-jadwal/pool/:nomor_pool`.
 *
 * Pure `query → data` functions: they call the same domain functions the Edge
 * handlers call (`getJadwalTandingPage`, `buildJadwalSeniLocals`,
 * `buildSeniPrintList`) and project the result through `shared/jadwal.ts` so the
 * DTO is the contract. No HTML is ever read or generated.
 *
 * No active tournament: the Edge handler redirects to `/tournament`; a JSON
 * loader cannot redirect the SPA, so it answers a 404 with the same Indonesian
 * message the neighbouring kategori loader uses, which the screens render as an
 * in-place notice with a link to the tournament list.
 *
 * The `seni-jadwal` loader is the data source for the read-only
 * `/pertandingan/lihat-jadwal/pool/:nomor_pool` page (and `/seni/jadwal`). The
 * screen file itself belongs to the live-seni workstream; this loader exists so
 * that screen has a contract to consume. The pool number is a `:param` segment
 * (`/api/v2/screens/seni-jadwal/pool/:nomor_pool`), matching the page URL.
 */
import type { Db } from '../../db/client'
import { findActiveTournament } from '../../db/repos'
import type { PertandinganListItem } from '../../domain/jadwal-tanding'
import { getJadwalTandingPage } from '../../domain/jadwal-tanding'
import type { SeniScheduleRow } from '../../domain/jadwal-seni'
import { buildJadwalSeniLocals, buildSeniPrintList } from '../../domain/jadwal-seni'
import type { Tournament } from '../../db/schema'
import {
  JADWAL_SENI_SCREEN_PATH,
  JADWAL_TANDING_SCREEN_PATH,
  SENI_JADWAL_ALL_SCREEN_PATH,
  SENI_JADWAL_SCREEN_PATH,
  jadwalSeniScreenSchema,
  jadwalTandingScreenSchema,
  seniJadwalScreenSchema,
  type JadwalSeniScreen,
  type JadwalTandingScreen,
  type ScheduleTournament,
  type SeniJadwalScreen,
  type TandingPeserta,
} from '../../../shared/jadwal'
import { ApiError } from '../errors'

export {
  JADWAL_SENI_SCREEN_PATH,
  JADWAL_TANDING_SCREEN_PATH,
  SENI_JADWAL_ALL_SCREEN_PATH,
  SENI_JADWAL_SCREEN_PATH,
}

/** The active tournament row, or the legacy "go pick one" error. */
function requireActiveTournament(database?: Db): Tournament {
  const active = findActiveTournament(database)
  if (!active) {
    throw new ApiError('NOT_FOUND', 'Belum ada turnamen aktif. Aktifkan turnamen terlebih dahulu.')
  }
  return active
}

/** Project the tournament row the schedule screens read (`jumlah_*`, flags). */
export function scheduleTournament(row: Tournament): ScheduleTournament {
  return {
    id: row.id,
    nama: row.nama,
    jumlah_gelanggang: row.jumlah_gelanggang,
    jumlah_pool: row.jumlah_pool,
    jadwal_generated: row.jadwal_generated,
    jadwal_seni_generated: row.jadwal_seni_generated,
  }
}

/** `PesilatSnapshot | {isBye} | null` → the projected corner cell. */
function projectPeserta(peserta: PertandinganListItem['merah']): TandingPeserta {
  if (peserta === null) return null
  if ('isBye' in peserta) return { isBye: true }
  return {
    id: peserta.id,
    nama: peserta.nama,
    kontingen: peserta.kontingen ? { id: peserta.kontingen.id, nama: peserta.kontingen.nama } : null,
  }
}

function projectTandingRow(row: PertandinganListItem) {
  return {
    id: row.id,
    version: row.version,
    nomor_partai: row.nomor_partai,
    nomor_gelanggang: row.nomor_gelanggang,
    kelas: row.kelas ? { id: row.kelas.id, nama: row.kelas.nama } : null,
    jenis: row.jenis,
    status: row.status,
    pemenang: row.pemenang,
    alasan_kemenangan: row.alasan_kemenangan,
    ronde: row.ronde,
    merah: projectPeserta(row.merah),
    biru: projectPeserta(row.biru),
  }
}

function projectSeniRow(row: SeniScheduleRow) {
  return {
    id: row.id,
    version: row.version,
    nomor_pool: row.nomor_pool,
    nomor_penampil: row.nomor_penampil,
    status: row.status,
    skor_akhir: row.skor_akhir,
    kategori: row.kategori
      ? { id: row.kategori.id, nama: row.kategori.nama, jenis: row.kategori.jenis }
      : null,
    pesilat: row.pesilat ? { id: row.pesilat.id, nama: row.pesilat.nama } : null,
    kontingen: row.kontingen ? { id: row.kontingen.id, nama: row.kontingen.nama } : null,
  }
}

/**
 * `GET /api/v2/screens/jadwal-tanding?kelas=<all|id>` — the locals of
 * `JadwalTandingController.jadwalTanding` plus the tournament header.
 */
export function loadJadwalTandingScreen(
  kelas: string | null,
  database?: Db,
): JadwalTandingScreen {
  const active = requireActiveTournament(database)
  const page = getJadwalTandingPage(active, { kelas }, database)

  return jadwalTandingScreenSchema.parse({
    tournament: scheduleTournament(active),
    kelasList: page.kelasList.map((row) => ({ id: row.id, nama: row.nama })),
    kelas: page.kelas ?? null,
    rondePertandinganList: page.rondePertandinganList.map((ronde) => ({
      ronde: ronde.ronde,
      pertandinganList: ronde.pertandinganList.map(projectTandingRow),
    })),
    gelanggangMap: Object.fromEntries(
      Object.entries(page.gelanggangMap).map(([nomor, rows]) => [
        nomor,
        rows.map(projectTandingRow),
      ]),
    ),
  })
}

/**
 * `GET /api/v2/screens/jadwal-seni?kategori=<all|id>` — the locals of
 * `JadwalSeniController.jadwalSeni` plus the tournament header (`jumlah_pool`).
 */
export function loadJadwalSeniScreen(
  kategori: string | null,
  database?: Db,
): JadwalSeniScreen {
  const active = requireActiveTournament(database)
  const locals = buildJadwalSeniLocals(active.id, kategori ?? undefined, database)

  return jadwalSeniScreenSchema.parse({
    tournament: scheduleTournament(active),
    kategoriList: locals.kategoriList.map((row) => ({
      id: row.id,
      nama: row.nama,
      jenis: row.jenis,
    })),
    pertandinganList: locals.pertandinganList.map(projectSeniRow),
    kategori:
      locals.kategori === null || locals.kategori === undefined ? null : String(locals.kategori),
    poolMap: Object.fromEntries(
      Object.entries(locals.poolMap).map(([nomor, rows]) => [nomor, rows.map(projectSeniRow)]),
    ),
  })
}

/**
 * `GET /api/v2/screens/seni-jadwal/pool/:nomor_pool` — the `seni.jadwal` locals
 * of `JadwalSeniController.lihatJadwal` (`buildSeniPrintList`), for the
 * read-only pool page. A missing `nomor_pool` returns the unfiltered list, which
 * is what the legacy `/seni/jadwal` variant renders.
 */
export function loadSeniJadwalScreen(
  nomorPool: string | null,
  database?: Db,
): SeniJadwalScreen {
  const active = requireActiveTournament(database)
  const pertandinganList = buildSeniPrintList(active.id, { nomorPool }, database)

  return seniJadwalScreenSchema.parse({
    nomor_pool: nomorPool,
    pertandinganList: pertandinganList.map((row) => ({
      id: row.id,
      kategori: row.kategori,
      pesilat: row.pesilat,
      kontingen: row.kontingen,
      nomor_penampil: row.nomor_penampil,
    })),
  })
}
