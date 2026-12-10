/**
 * Kategori port — `KategoriController` + `KategoriService`
 * (legacy `app/Controllers/Http/KategoriController.js`,
 * `app/Services/KategoriService.js`).
 *
 * The index page is driven by `KategoriService.getKategoriList`, which — unlike
 * `TournamentService.getKategoriTypes` — lists **only** KONTINGEN and KELAS
 * (`kategoriSeniList` is rendered from a separate query). The JSON shape is
 * pinned by `fixtures/legacy/services/kategori-list.json`.
 *
 * `save`/`update`/`delete` pick the table from the posted `type`
 * (`KONTINGEN|KELAS|SENI|JABATAN`); an unknown type crashes in legacy
 * (`new undefined()`), which surfaces as the framework 500 — preserved.
 *
 * `manual-update` is a GET utility that rewrites every `kategori_seni.jenis`
 * from its name, across **all** tournaments (no tournament filter, audit 01
 * §10.4), and answers `{"success":true,"count":N}`.
 */
import { asc } from 'drizzle-orm'
import { db as appDb, type Db } from '../db/client'
import {
  createJabatan,
  createKategoriSeni,
  createKelas,
  createKontingen,
  deleteJabatan,
  deleteKategoriSeni,
  deleteKelas,
  deleteKontingen,
  findJabatan,
  findKategoriSeni,
  findKelas,
  findKontingen,
  kategoriSeni,
  listJabatan,
  listKategori,
  listKategoriSeni,
  updateJabatan,
  updateKategoriSeni,
  updateKelas,
  updateKontingen,
  type KategoriGroup,
} from '../db/repos'
import type { Jabatan, KategoriSeni, Kelas, Kontingen } from '../db/schema'

export type KategoriType = 'KONTINGEN' | 'KELAS' | 'SENI' | 'JABATAN'

/** A master row from any of the four category tables. */
export type KategoriRow = Kontingen | Kelas | KategoriSeni | Jabatan

export interface KategoriTypeGroup {
  type: KategoriType
  name: string
  list?: KategoriRow[]
}

/**
 * `KategoriService.getKategoriTypes` (the two types the index renders).
 * The four-type list lives in `getAllKategoriTypes` for `KategoriController`.
 */
export function getKategoriTypes(): KategoriTypeGroup[] {
  return [
    { type: 'KONTINGEN', name: 'Kontingen' },
    { type: 'KELAS', name: 'Kelas' },
  ]
}

/** `TournamentService.getKategoriTypes` (all four, used by the peserta forms). */
export function getAllKategoriTypes(): KategoriTypeGroup[] {
  return [
    { type: 'KONTINGEN', name: 'Kontingen' },
    { type: 'KELAS', name: 'Kelas' },
    { type: 'SENI', name: 'Kategori Seni' },
    { type: 'JABATAN', name: 'Jabatan' },
  ]
}

/**
 * `KategoriService.getKategoriList(tournament_id)` — the page's `typeList`
 * local, byte-compatible with `fixtures/legacy/services/kategori-list.json`.
 */
export function getKategoriList(
  tournamentId: number,
  database: Db = appDb(),
): [KategoriGroup<Kontingen>, KategoriGroup<Kelas>] {
  return listKategori(tournamentId, database)
}

/** `KategoriService.getKategoriSeniList` — raw rows (not JSON) in id order. */
export function getKategoriSeniList(tournamentId: number, database: Db = appDb()): KategoriSeni[] {
  return listKategoriSeni(tournamentId, database)
}

/** `KategoriService.getKategoriListByType` — rows of one master table. */
export function getKategoriListByType(
  type: string | null | undefined,
  tournamentId: number,
  database: Db = appDb(),
): KategoriRow[] {
  switch (type) {
    case 'KONTINGEN':
      return listKategori(tournamentId, database)[0].list
    case 'KELAS':
      return listKategori(tournamentId, database)[1].list
    case 'SENI':
      return listKategoriSeni(tournamentId, database)
    case 'JABATAN':
      return listJabatan(tournamentId, database)
    default:
      // Legacy: factory returned undefined and `new Kategori()` threw a
      // TypeError → framework 500. Keep the failure, not the exact wording.
      throw new Error(`unknown kategori type: ${String(type)}`)
  }
}

/** `KategoriService.getKelasList` / `getKontingenList` (raw `toJSON()` rows). */
export function getKelasList(tournamentId: number, database: Db = appDb()): Kelas[] {
  return listKategori(tournamentId, database)[1].list
}

export function getKontingenList(tournamentId: number, database: Db = appDb()): Kontingen[] {
  return listKategori(tournamentId, database)[0].list
}

/* ------------------------------------------------------------------------- */
/* create / update / delete (all four types)                                  */
/* ------------------------------------------------------------------------- */

/**
 * `KategoriService.createKategori({nama, type}, tournament_id)`.
 *
 * Legacy inserted no `jenis` for the SENI factory; the clean schema makes that
 * column `NOT NULL CHECK (jenis IN ('TUNGGAL','GANDA','REGU'))`, so the
 * impossible-through-the-UI SENI branch falls back to `TUNGGAL` (the seni
 * create/edit pages carry an explicit `jenis` select).
 */
export function createKategori(
  input: { nama?: string | null; type?: string | null },
  tournamentId: number,
  database: Db = appDb(),
): KategoriRow {
  const nama = (input.nama ?? null) as string
  switch (input.type) {
    case 'KONTINGEN':
      return createKontingen({ tournament_id: tournamentId, nama }, database)
    case 'KELAS':
      return createKelas({ tournament_id: tournamentId, nama }, database)
    case 'SENI':
      return createKategoriSeni({ tournament_id: tournamentId, nama, jenis: 'TUNGGAL' }, database)
    case 'JABATAN':
      return createJabatan({ tournament_id: tournamentId, nama }, database)
    default:
      throw new Error(`unknown kategori type: ${String(input.type)}`)
  }
}

/**
 * `KategoriService.updateKategori({id, nama, type})` — `findOrFail` + merge.
 * `undefined` means "not found" (the handler answers the legacy 404).
 */
export function updateKategori(
  input: { id?: string | number | null; nama?: string | null; type?: string | null },
  database: Db = appDb(),
): KategoriRow | undefined {
  const id = toId(input.id)
  if (id === null) return undefined
  const nama = (input.nama ?? null) as string

  switch (input.type) {
    case 'KONTINGEN':
      return findKontingen(id, database) ? updateKontingen(id, { nama }, database) : undefined
    case 'KELAS':
      return findKelas(id, database) ? updateKelas(id, { nama }, database) : undefined
    case 'SENI':
      return findKategoriSeni(id, database) ? updateKategoriSeni(id, { nama }, database) : undefined
    case 'JABATAN':
      return findJabatan(id, database) ? updateJabatan(id, { nama }, database) : undefined
    default:
      throw new Error(`unknown kategori type: ${String(input.type)}`)
  }
}

/** `KategoriService.deleteKategori({id, type})` — `findOrFail` + delete. */
export function deleteKategori(
  input: { id?: string | number | null; type?: string | null },
  database: Db = appDb(),
): boolean {
  const id = toId(input.id)
  if (id === null) return false

  switch (input.type) {
    case 'KONTINGEN':
      return findKontingen(id, database) ? deleteKontingen(id, database) : false
    case 'KELAS':
      return findKelas(id, database) ? deleteKelas(id, database) : false
    case 'SENI':
      return findKategoriSeni(id, database) ? deleteKategoriSeni(id, database) : false
    case 'JABATAN':
      return findJabatan(id, database) ? deleteJabatan(id, database) : false
    default:
      throw new Error(`unknown kategori type: ${String(input.type)}`)
  }
}

/* ------------------------------------------------------------------------- */
/* Kategori seni                                                              */
/* ------------------------------------------------------------------------- */

/** `KategoriController.saveSeni`: new KategoriSeni with the active tournament. */
export function createKategoriSeniRecord(
  input: { nama?: string | null; jenis?: string | null },
  tournamentId: number,
  database: Db = appDb(),
): KategoriSeni {
  return createKategoriSeni(
    {
      tournament_id: tournamentId,
      nama: (input.nama ?? null) as string,
      jenis: (input.jenis ?? null) as 'TUNGGAL' | 'GANDA' | 'REGU',
    },
    database,
  )
}

/** `KategoriSeni.find(params.id)` — also the `findOrFail` path for `editSeni`. */
export function findKategoriSeniById(id: number | string, database: Db = appDb()): KategoriSeni | undefined {
  const numeric = toId(id)
  return numeric === null ? undefined : findKategoriSeni(numeric, database)
}

/**
 * `KategoriController.updateSeni`: `KategoriSeni.find` (NOT findOrFail) then
 * mutate. A missing row dereferences `null` in legacy → 500; we throw so the
 * status stays the same instead of silently answering 404.
 */
export function updateKategoriSeniRecord(
  input: { id?: string | number | null; nama?: string | null; jenis?: string | null },
  database: Db = appDb(),
): KategoriSeni {
  const id = toId(input.id)
  const existing = id === null ? undefined : findKategoriSeni(id, database)
  if (!existing) throw new Error(`kategori_seni not found: ${String(input.id)}`)
  return updateKategoriSeni(
    id!,
    {
      nama: (input.nama ?? null) as string,
      jenis: (input.jenis ?? null) as KategoriSeni['jenis'],
    },
    database,
  )!
}

/** `KategoriController.deleteSeni` (GET): `find` + delete, 500 on a bad id. */
export function deleteKategoriSeniRecord(id: number | string, database: Db = appDb()): KategoriSeni {
  const numeric = toId(id)
  const existing = numeric === null ? undefined : findKategoriSeni(numeric, database)
  if (!existing) throw new Error(`kategori_seni not found: ${String(id)}`)
  deleteKategoriSeni(numeric!, database)
  return existing
}

/** `s.include(nama, 'Tunggal' | 'Ganda' | 'Regu')` — case-sensitive. */
export function jenisFromName(nama: string | null | undefined): 'TUNGGAL' | 'GANDA' | 'REGU' | undefined {
  if (nama === null || nama === undefined) return undefined
  if (nama.includes('Tunggal')) return 'TUNGGAL'
  if (nama.includes('Ganda')) return 'GANDA'
  if (nama.includes('Regu')) return 'REGU'
  return undefined
}

/**
 * `KategoriController.manualUpdateKategori` — rewrites `jenis` for every
 * `kategori_seni` row (all tournaments), counting the rows it touched.
 * Returns the count for the `{"success":true,"count":N}` JSON body.
 */
export function manualUpdateKategoriSeni(database: Db = appDb()): number {
  const rows = database.select().from(kategoriSeni).orderBy(asc(kategoriSeni.id)).all()
  let count = 0
  for (const row of rows) {
    const jenis = jenisFromName(row.nama)
    if (!jenis) continue
    updateKategoriSeni(row.id, { jenis }, database)
    count++
  }
  return count
}

/* ------------------------------------------------------------------------- */
/* helpers                                                                    */
/* ------------------------------------------------------------------------- */

function toId(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}
