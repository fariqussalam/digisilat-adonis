/**
 * Rekap screen loaders — the static summary pages `/pertandingan/rekap-juara`
 * and `/pertandingan/rekap-medali` (plus the documented `rekap-medali-seni`
 * 501 contract).
 *
 * Both pages are plain Bootstrap tables in the legacy UI; their loaders mirror
 * the Edge handlers exactly (`getKelasList` + `getRekapJuara` per class;
 * `getRekapMedali` for the matrix) and project the result through
 * `shared/jadwal.ts`.
 *
 * `rekap-medali` keeps the legacy failure mode for invalid data: the seeded DB
 * attributes a medal to a kontingen of the deleted tournament 3, so
 * `getRekapMedali` throws and the API seam answers `500` — exactly the captured
 * legacy status. The React screen renders that as an error with retry.
 *
 * `rekap-medali-seni` answers the documented 501 (plan §6 #6): the legacy route
 * rendered `rekap.rekap-medali-seni`, a view that never existed, and the domain
 * has no seni medal aggregation. The screen shows the same message instead of
 * inventing a ranking.
 */
import type { Db } from '../../db/client'
import type { JuaraEntry } from '../../db/repos'
import { findActiveTournament } from '../../db/repos'
import type { Tournament } from '../../db/schema'
import { getKelasList, getRekapJuara, getRekapMedali } from '../../domain/rekap'
import {
  REKAP_JUARA_SCREEN_PATH,
  REKAP_MEDALI_SCREEN_PATH,
  REKAP_MEDALI_SENI_SCREEN_PATH,
  rekapJuaraScreenSchema,
  rekapMedaliScreenSchema,
  type JuaraAthlete,
  type RekapJuaraScreen,
  type RekapMedaliScreen,
} from '../../../shared/jadwal'
import { ApiError } from '../errors'

export {
  REKAP_JUARA_SCREEN_PATH,
  REKAP_MEDALI_SCREEN_PATH,
  REKAP_MEDALI_SENI_SCREEN_PATH,
}

/** The `rekap-medali-seni` screen contract: the legacy route never worked. */
export const REKAP_MEDALI_SENI_NOT_IMPLEMENTED =
  'Rekap medali seni belum tersedia: tampilan ini tidak pernah ada pada aplikasi lama (HTTP 501).'

function requireActiveTournament(database?: Db): Tournament {
  const active = findActiveTournament(database)
  if (!active) {
    throw new ApiError('NOT_FOUND', 'Belum ada turnamen aktif. Aktifkan turnamen terlebih dahulu.')
  }
  return active
}

/** The tournament header both recap screens use (same projection as jadwal). */
function tournamentHeader(row: Tournament) {
  return {
    id: row.id,
    nama: row.nama,
    jumlah_gelanggang: row.jumlah_gelanggang,
    jumlah_pool: row.jumlah_pool,
    jadwal_generated: row.jadwal_generated,
    jadwal_seni_generated: row.jadwal_seni_generated,
  }
}

/**
 * A `JuaraEntry` → the printable cell. The `{isBye}` sentinel carries no
 * athlete, and legacy printed the missing relation as an empty cell; both map
 * to `null` so the screen renders `-`.
 */
function projectJuara(entry: JuaraEntry | undefined): JuaraAthlete | null {
  if (!entry) return null
  const peserta = entry.pesilat
  if ('isBye' in peserta) return null
  return {
    nama: peserta.nama,
    kontingen: peserta.kontingen?.nama ?? null,
  }
}

/**
 * `GET /api/v2/screens/rekap-juara` — `JadwalTandingController.rekapJuara`:
 * one block per class owning a match, in `getKelasList` (first-match) order.
 */
export function loadRekapJuaraScreen(database?: Db): RekapJuaraScreen {
  const active = requireActiveTournament(database)
  const kelasList = getKelasList(active.id, database)

  const juaraList = kelasList.map((kelasId) => {
    const rekap = getRekapJuara(kelasId, active.id, database)
    return {
      kelas: { id: rekap.kelas.id, nama: rekap.kelas.nama },
      juara1: projectJuara(rekap.juara1),
      juara2: projectJuara(rekap.juara2),
      juara3: [projectJuara(rekap.juara3[0]), projectJuara(rekap.juara3[1])] as [
        JuaraAthlete | null,
        JuaraAthlete | null,
      ],
    }
  })

  return rekapJuaraScreenSchema.parse({
    tournament: tournamentHeader(active),
    juaraList,
  })
}

/**
 * `GET /api/v2/screens/rekap-medali` — `JadwalTandingController.rekapMedali`.
 *
 * Missing per-class counters become `null` (the Edge view printed them as an
 * empty string, plan §11 decision 3); every class always gets a triple.
 */
export function loadRekapMedaliScreen(database?: Db): RekapMedaliScreen {
  const active = requireActiveTournament(database)
  const rekap = getRekapMedali(active.id, database)

  const kelasList = rekap.kelasList.map((row) => ({ kelas_id: row.kelas_id, nama: row.nama }))
  const kontingenList = rekap.kontingenList.map((row) => ({ id: row.id, nama: row.nama }))

  const rekapList = Object.fromEntries(
    kontingenList.map((kontingen) => {
      const entry = rekap.rekapList[String(kontingen.id)]
      const jumlah = entry?.jumlah ?? { emas: 0, perak: 0, perunggu: 0, total: 0 }
      const jumlahPerKelas = Object.fromEntries(
        kelasList.map((kelas) => {
          const counts = entry?.jumlahPerKelas[String(kelas.kelas_id)]
          return [
            String(kelas.kelas_id),
            {
              emas: counts?.emas ?? null,
              perak: counts?.perak ?? null,
              perunggu: counts?.perunggu ?? null,
            },
          ]
        }),
      )
      return [
        String(kontingen.id),
        { kontingen, jumlah: { ...jumlah }, jumlahPerKelas },
      ]
    }),
  )

  return rekapMedaliScreenSchema.parse({
    tournament: tournamentHeader(active),
    kelasList,
    kontingenList,
    rekapList,
  })
}

/** `GET /api/v2/screens/rekap-medali-seni` — the documented 501, as JSON. */
export function loadRekapMedaliSeniScreen(database?: Db): never {
  requireActiveTournament(database)
  throw new ApiError('INTERNAL', REKAP_MEDALI_SENI_NOT_IMPLEMENTED, 501)
}
