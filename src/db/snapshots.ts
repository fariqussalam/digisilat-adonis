/**
 * Legacy row snapshots shared by the JSON payload composers and the recap
 * service (`PesilatService.getPesilatTanding`, `Kelas.toJSON`, `Kontingen.toJSON`).
 *
 * The seeded `data_pertandingan` blobs are **stale snapshots** (they embed e.g.
 * `kelas.nama = "A Putra"` while the relation row is `"A Putra 1"`, and a
 * `kontingen#5` that still points at the deleted tournament 3). Payloads must
 * therefore always resolve relations from the live tables and only then shape
 * them — never copy the blob. One legacy value that *is* part of the public
 * contract is `kontingen.tournament_id = 3`; it is restored from `legacy_ref`.
 */
import { and, eq } from 'drizzle-orm'
import type { Db } from './client'
import { db as appDb } from './client'
import { legacyRef, type Kelas, type Kontingen } from './schema'

export interface KelasSnapshot {
  id: number
  created_at: string | null
  updated_at: string | null
  nama: string
  tournament_id: number | null
}

export interface KontingenSnapshot {
  id: number
  created_at: string | null
  updated_at: string | null
  nama: string
  tournament_id: number | null
}

export interface PesilatSnapshot {
  id: number
  created_at: string | null
  updated_at: string | null
  nama: string
  kontingen_id: number | null
  kelas_id: number
  tournament_id: number
  kelas: KelasSnapshot | null
  kontingen: KontingenSnapshot | null
}

/** Minimal shape of `findPesilatWithRelations` output (avoids a repo import cycle). */
export interface PesilatRelationRow {
  id: number
  created_at: string | null
  updated_at: string | null
  nama: string
  kontingen_id: number | null
  kelas_id: number
  tournament_id: number
  kelas: Kelas | null
  kontingen: Kontingen | null
}

export function getLegacyRefValue(
  entity: string,
  rowId: number,
  field: string,
  database: Db,
): number | null {
  return (
    database
      .select({ value: legacyRef.value })
      .from(legacyRef)
      .where(and(eq(legacyRef.entity, entity), eq(legacyRef.row_id, rowId), eq(legacyRef.field, field)))
      .get()?.value ?? null
  )
}

export function kelasSnapshot(row: Kelas | null | undefined): KelasSnapshot | null {
  if (!row) return null
  return {
    id: row.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    nama: row.nama,
    tournament_id: row.tournament_id,
  }
}

/**
 * `legacy_ref` overrides for many kontingen rows at once (`DB/batch.ts` builds
 * this with one `IN (...)` query). When supplied it must be **complete for every
 * kontingen row the caller will snapshot**: an absent key means "no legacy
 * override", exactly like a `legacy_ref` miss. This keeps the per-request query
 * count constant without changing a single payload byte.
 */
export type LegacyTournamentOverrides = ReadonlyMap<number, number>

export function kontingenSnapshot(
  row: Kontingen | null | undefined,
  database: Db = appDb(),
  legacyTournament?: LegacyTournamentOverrides,
): KontingenSnapshot | null {
  if (!row) return null
  const legacyTournamentId = legacyTournament
    ? (legacyTournament.get(row.id) ?? null)
    : getLegacyRefValue('kontingen', row.id, 'tournament_id', database)
  return {
    id: row.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    nama: row.nama,
    tournament_id: legacyTournamentId ?? row.tournament_id,
  }
}

/** Exact `Pesilat` snapshot embedded in `merah`/`biru`, recaps and exports. */
export function pesilatSnapshot(
  row: PesilatRelationRow,
  database: Db = appDb(),
  legacyTournament?: LegacyTournamentOverrides,
): PesilatSnapshot {
  return {
    id: row.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    nama: row.nama,
    kontingen_id: row.kontingen_id,
    kelas_id: row.kelas_id,
    tournament_id: row.tournament_id,
    kelas: kelasSnapshot(row.kelas),
    kontingen: kontingenSnapshot(row.kontingen, database, legacyTournament),
  }
}
