/**
 * `GET /api/v2/screens/tournament/form/:id` — the edit form payload.
 *
 * Thin and pure, like `screens/tournaments.ts`: the domain row in, a validated
 * DTO out. Only the fields the Edge edit form dereferences are projected
 * (`id/nama/tempat/waktu/logo_1/logo_2`); the schema asserts the wire contract.
 *
 * A missing/invalid `id` is a `BAD_REQUEST`; an unknown row is a `NOT_FOUND`
 * (the Edge handler answered 404 for `findTournamentById` before rendering).
 */
import type { Db } from '../../db/client'
import { findTournamentById } from '../../domain/tournament'
import {
  tournamentEditPayloadSchema,
  type TournamentEditPayload,
} from '../../../shared/tournament'
import { ApiError } from '../errors'

export function loadTournamentEditScreen(id: string | null, database?: Db): TournamentEditPayload {
  const tournamentId = id?.trim()
  if (!tournamentId) {
    throw new ApiError('BAD_REQUEST', 'Parameter id wajib diisi.')
  }

  const tournament = findTournamentById(tournamentId, database)
  if (!tournament) {
    throw new ApiError('NOT_FOUND', `Turnamen tidak ditemukan: ${tournamentId}`)
  }

  return tournamentEditPayloadSchema.parse({
    tournament: {
      id: tournament.id,
      nama: tournament.nama,
      tempat: tournament.tempat,
      waktu: tournament.waktu,
      logo_1: tournament.logo_1,
      logo_2: tournament.logo_2,
    },
  })
}
