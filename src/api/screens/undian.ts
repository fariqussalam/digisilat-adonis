/**
 * `/api/v2/screens/undian/{tanding,seni,bagan}` loaders.
 *
 * Thin and pure, like the other screen loaders: the Edge page locals in, a
 * validated DTO out. The domain functions are reused unchanged, so the three
 * legacy render branches (no filter / filter picked / draw exists) survive the
 * cutover. A missing active tournament is a `NOT_FOUND`, matching the Edge
 * handlers' "no active tournament -> 302 /tournament" precondition.
 *
 * Only what the React screens render is projected: relation rows shrink to
 * `{id, nama}` (and `jenis` for kategori seni), timestamps/FKs are dropped, and
 * `nomor_undian` is normalised to the draw number or `'-'` exactly like the
 * Edge `@set` fallback. The raw `TEMPLATE_BAGAN` setting is passed through as
 * text because the bracket renderer parses it client-side (as legacy did).
 */
import type { Db } from '../../db/client'
import { findActiveTournament, getSetting } from '../../db/repos'
import { TEMPLATE_BAGAN_SETTING } from '../../domain/bracket'
import { getUndianSeniPage, getUndianTandingPage } from '../../domain/undian'
import type { Undian } from '../../db/schema'
import {
  undianBaganPageSchema,
  undianSeniPageSchema,
  undianTandingPageSchema,
  type UndianBaganPage,
  type UndianSeniPage,
  type UndianTandingPage,
  type UndianTournament,
} from '../../../shared/undian'
import { ApiError } from '../errors'

/** Active tournament projection, or a 404-shaped API error (Edge redirected). */
export function activeUndianTournament(database?: Db): UndianTournament {
  const tournament = findActiveTournament(database)
  if (!tournament) {
    throw new ApiError('NOT_FOUND', 'Tidak ada turnamen aktif.')
  }
  return { id: tournament.id, nama: tournament.nama }
}

function relationRef(row: { id: number; nama: string } | null): { id: number; nama: string } | null {
  return row === null ? null : { id: row.id, nama: row.nama }
}

function projectUndian(row: Undian | null | undefined): UndianTandingPage['undian'] {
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
 * `UndianController.tanding` locals for `GET ?kelas=`.
 *
 * Branch rule: every optional field is copied only when the domain set it, so
 * the React screen can distinguish "no class selected" (missing `pesilatList`)
 * from "class selected, zero athletes" (`pesilatList: []`).
 */
export function loadUndianTandingScreen(
  kelasQuery: string | null,
  database?: Db,
): UndianTandingPage {
  const tournament = activeUndianTournament(database)
  const page = getUndianTandingPage(tournament.id, kelasQuery, database)

  return undianTandingPageSchema.parse({
    tournament,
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

/** `UndianController.seni` locals for `GET ?kategori=`. */
export function loadUndianSeniScreen(
  kategoriQuery: string | null,
  database?: Db,
): UndianSeniPage {
  const tournament = activeUndianTournament(database)
  const page = getUndianSeniPage(tournament.id, kategoriQuery, database)

  return undianSeniPageSchema.parse({
    tournament,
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

/** `UndianController.bagan` locals: active tournament + raw template setting. */
export function loadUndianBaganScreen(database?: Db): UndianBaganPage {
  const tournament = activeUndianTournament(database)
  return undianBaganPageSchema.parse({
    tournament,
    templateBagan: getSetting(TEMPLATE_BAGAN_SETTING, database),
  })
}
