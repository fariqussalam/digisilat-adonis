import { type Kelas, type Kontingen } from './schema'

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

export function kontingenSnapshot(
  row: Kontingen | null | undefined,
): KontingenSnapshot | null {
  if (!row) return null
  return {
    id: row.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    nama: row.nama,
    tournament_id: row.tournament_id,
  }
}

/** Exact `Pesilat` snapshot embedded in `merah`/`biru`, recaps and exports. */
export function pesilatSnapshot(
  row: PesilatRelationRow,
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
    kontingen: kontingenSnapshot(row.kontingen),
  }
}
