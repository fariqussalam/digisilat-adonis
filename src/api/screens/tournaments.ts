/**
 * `GET /api/v2/screens/tournaments` — the tournament list screen payload.
 *
 * Thin and pure: rows in, validated DTO out. The zod schema both projects the
 * DTO (only `id/nama/tempat/waktu/is_active`) and asserts the wire contract, so
 * an unexpected row shape fails here instead of leaking to the client.
 *
 * Ordering is the domain's (`getTournamentList` → `ORDER BY id`), which is what
 * the legacy `Tournament.all()` list rendered.
 */
import { tournamentListSchema, type TournamentList } from '../../../shared/tournament'
import type { Db } from '../../db/client'
import { getTournamentList } from '../../domain/tournament'

/** Versioned path owned by this route module. */
export const TOURNAMENTS_SCREEN_PATH = '/api/v2/screens/tournaments'

export function loadTournamentsScreen(database?: Db): TournamentList {
  const tournaments = getTournamentList(database).map((row) => ({
    id: row.id,
    nama: row.nama,
    tempat: row.tempat,
    waktu: row.waktu,
    is_active: row.is_active,
    jadwal_generated: row.jadwal_generated,
    jadwal_seni_generated: row.jadwal_seni_generated,
  }))
  return tournamentListSchema.parse({ tournaments })
}
