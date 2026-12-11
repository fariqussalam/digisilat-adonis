/**
 * Kategori screens loaders.
 *
 * `GET /api/v2/screens/kategori` mirrors `KategoriController.index`:
 * - `getKategoriList(activeId)` for the KONTINGEN/KELAS tables,
 * - `getKategoriSeniList(activeId)` for the seni table.
 * The active tournament is resolved with `findActiveTournament` against the
 * injected `database` (the HTTP middleware helper opens its own handle) and is
 * returned as `null` when absent, so the screen redirects to `/tournament` like
 * the Edge handler's `requireTournament` instead of dereferencing a missing id.
 *
 * `GET /api/v2/screens/kategori-seni/form/:id` is the tiny edit payload: the
 * `KategoriSeni.find` row the Edge form pre-filled (404 when missing, which
 * matches the Edge `editSeni` handler).
 */
import { tournamentRowSchema } from '../../../shared/tournament'
import {
  kategoriListSchema,
  kategoriSeniEditPayloadSchema,
  type KategoriList,
  type KategoriSeniEditPayload,
} from '../../../shared/kategori'
import type { Db } from '../../db/client'
import { findActiveTournament } from '../../db/repos'
import type { Tournament } from '../../db/schema'
import { findKategoriSeniById, getKategoriList, getKategoriSeniList } from '../../domain/kategori'
import { ApiError } from '../errors'

/** The seven list-row fields the shared `tournamentRowSchema` exposes. */
function projectActiveTournament(tournament: Tournament | undefined) {
  if (!tournament) return null
  return tournamentRowSchema.parse({
    id: tournament.id,
    nama: tournament.nama,
    tempat: tournament.tempat,
    waktu: tournament.waktu,
    is_active: tournament.is_active,
    jadwal_generated: tournament.jadwal_generated,
    jadwal_seni_generated: tournament.jadwal_seni_generated,
  })
}

export function loadKategoriScreen(database?: Db): KategoriList {
  const active = findActiveTournament(database)

  const typeList = active
    ? getKategoriList(active.id, database).map((group) => ({
        type: group.type,
        name: group.name,
        list: (group.list ?? []).map((row) => ({ id: row.id, nama: row.nama })),
      }))
    : []

  const kategoriSeniList = active
    ? getKategoriSeniList(active.id, database).map((row) => ({
        id: row.id,
        nama: row.nama,
        jenis: row.jenis,
      }))
    : []

  return kategoriListSchema.parse({
    tournament: projectActiveTournament(active),
    typeList,
    kategoriSeniList,
  })
}

export function loadKategoriSeniEditScreen(
  id: string | null,
  database?: Db,
): KategoriSeniEditPayload {
  const kategoriId = id?.trim()
  if (!kategoriId) {
    throw new ApiError('BAD_REQUEST', 'Parameter id wajib diisi.')
  }

  const kategori = findKategoriSeniById(kategoriId, database)
  if (!kategori) {
    throw new ApiError('NOT_FOUND', `Kategori seni tidak ditemukan: ${kategoriId}`)
  }

  return kategoriSeniEditPayloadSchema.parse({
    kategori: { id: kategori.id, nama: kategori.nama, jenis: kategori.jenis },
  })
}
