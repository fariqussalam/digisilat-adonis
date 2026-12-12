/**
 * Peserta port — `PesertaController` + `PesilatService`
 * (legacy `app/Controllers/Http/PesertaController.js`,
 * `app/Services/PesilatService.js`).
 *
 * Two "type" mechanisms coexist in the legacy routes and are preserved:
 *  - `save`/`update`/`delete` take `type` from the **request body**
 *    (`request.input('type')` / `request.only(['id','type'])`),
 *  - `createGroup`/`saveGroup` take it from the **path** param.
 * The views post the hidden body field, so both agree in the UI.
 *
 * Documented crash bugs that are fixed here (nothing else changes):
 *  1. bulk inserts are awaited instead of `_.each(x, async …)` fire-and-forget,
 *  2. the "kontingen not found" redirect now `return`s (legacy continued into
 *     `kontingen.id` ⇒ guaranteed 500),
 *  3. a single `nama`/`kelas`/`kategori` form value is treated as one row
 *     (legacy `_.each('Okky', …)` iterated the characters of the name),
 *  4. unselected (empty) `kelas`/`kategori` selects are dropped instead of
 *     binding `''` to an INTEGER FK.
 */
import { loadKategoriSeniMap, loadKontingenMap } from '../db/batch'
import { eq } from 'drizzle-orm'
import { db as appDb, type Db } from '../db/client'
import {
  createOfficial,
  createPesilat,
  createPesilatSeni,
  deleteOfficial,
  deletePesilat,
  deletePesilatSeni,
  findKategoriSeni,
  findKontingen,
  findOfficial,
  findPesilat,
  findPesilatSeni,
  listOfficialsWithRelations,
  listPesilatWithRelations,
  listPesilatSeni,
  updateOfficial,
  updatePesilat,
  updatePesilatSeni,
  type OfficialWithRelations,
  type PesilatWithRelations,
} from '../db/repos'
import {
  anggotaSeni,
  pesertaUndian,
  type Jabatan,
  type KategoriSeni,
  type Kelas,
  type Kontingen,
  type Official,
  type Pesilat,
  type PesilatSeni,
} from '../db/schema'

/**
 * Legacy `PesilatService.getPesilatSeniList` attaches the relation under the
 * camelCase key `kategoriSeni` (the view reads `pesilat.kategoriSeni.nama`).
 */
export interface PesilatSeniListRow extends PesilatSeni {
  kategoriSeni: KategoriSeni | null
  kontingen: Kontingen | null
}

export type PesertaType = 'tanding' | 'seni' | 'official'

/** Legacy body types used to pick the field map (`typeProps`). */
const TYPE_PROPS = {
  tanding: ['nama', 'kelas', 'kontingen'],
  seni: ['nama', 'kategoriSeni', 'kontingen'],
  official: ['nama', 'jabatan', 'kontingen'],
} as const

export type PesertaFormType = keyof typeof TYPE_PROPS

export function isPesertaFormType(value: unknown): value is PesertaFormType {
  return value === 'tanding' || value === 'seni' || value === 'official'
}

/** The `request.only([...])` field list for a posted type. */
export function pesertaTypeProps(type: unknown): readonly string[] | undefined {
  return isPesertaFormType(type) ? TYPE_PROPS[type] : undefined
}

/* ------------------------------------------------------------------------- */
/* Lists                                                                      */
/* ------------------------------------------------------------------------- */

/** `PesilatService.getPesilatTandingList`. */
export function getPesilatTandingList(tournamentId: number, database: Db = appDb()): PesilatWithRelations[] {
  return listPesilatWithRelations(tournamentId, database)
}

/**
 * `PesilatService.getPesilatSeniList` (relation key is `kategoriSeni`).
 * Batched (was one kategori + one kontingen query per athlete).
 */
export function getPesilatSeniList(tournamentId: number, database: Db = appDb()): PesilatSeniListRow[] {
  const rows = listPesilatSeni({ tournamentId }, database)
  const kategoriMap = loadKategoriSeniMap(
    rows.map((row) => row.kategori_seni_id),
    database,
  )
  const kontingenMap = loadKontingenMap(
    rows.map((row) => row.kontingen_id),
    database,
  )
  return rows.map((row) => ({
    ...row,
    kategoriSeni: kategoriMap.get(row.kategori_seni_id) ?? null,
    kontingen: row.kontingen_id === null ? null : kontingenMap.get(row.kontingen_id) ?? null,
  }))
}

/** `PesilatService.getOfficialList`. */
export function getOfficialList(tournamentId: number, database: Db = appDb()): OfficialWithRelations[] {
  return listOfficialsWithRelations(tournamentId, database)
}

/* ------------------------------------------------------------------------- */
/* Single row lookups (create/edit/update/delete)                             */
/* ------------------------------------------------------------------------- */

export type PesertaRow = Pesilat | PesilatSeni | Official

/** Legacy `Pesilat.find` / `PesilatSeni.find` / `Official.find` (else branch). */
export function findPeserta(
  type: string | null | undefined,
  id: number | string,
  database: Db = appDb(),
): PesertaRow | undefined {
  const numeric = toId(id)
  if (numeric === null) return undefined
  if (type === 'tanding') return findPesilat(numeric, database)
  if (type === 'seni') return findPesilatSeni(numeric, database)
  return findOfficial(numeric, database)
}

export interface PesertaInput {
  nama?: string | null
  kelas?: string | number | null
  kategoriSeni?: string | number | null
  jabatan?: string | number | null
  kontingen?: string | number | null
}

/**
 * `PesertaController.save`. Unknown/absent types fall into the `else`
 * (official) branch exactly like legacy; an absent `nama` then violates the
 * `NOT NULL` column and surfaces as the legacy 500.
 */
export function createPeserta(
  type: string | null | undefined,
  input: PesertaInput,
  tournamentId: number,
  database: Db = appDb(),
): PesertaRow {
  if (type === 'tanding') {
    return createPesilat(
      {
        nama: (input.nama ?? null) as string,
        kontingen_id: (toId(input.kontingen) ?? null) as number,
        kelas_id: (toId(input.kelas) ?? null) as number,
        tournament_id: tournamentId,
      },
      database,
    )
  }
  if (type === 'seni') {
    return createPesilatSeni(
      {
        nama: input.nama ?? null,
        kontingen_id: (toId(input.kontingen) ?? null) as number,
        kategori_seni_id: (toId(input.kategoriSeni) ?? null) as number,
        tournament_id: tournamentId,
      },
      database,
    )
  }
  return createOfficial(
    {
      nama: (input.nama ?? null) as string,
      kontingen_id: toId(input.kontingen),
      jabatan_id: toId(input.jabatan),
      tournament_id: tournamentId,
    },
    database,
  )
}

/**
 * `PesertaController.update` — legacy `find` (not findOrFail) then mutate, so a
 * missing id dereferences `null` → 500. Returning `undefined` lets the handler
 * reproduce that status.
 */
export function updatePeserta(
  type: string | null | undefined,
  id: number | string,
  input: PesertaInput,
  tournamentId: number,
  database: Db = appDb(),
): PesertaRow | undefined {
  const numeric = toId(id)
  if (numeric === null) return undefined

  if (type === 'tanding') {
    if (!findPesilat(numeric, database)) return undefined
    return updatePesilat(
      numeric,
      {
        nama: (input.nama ?? null) as string,
        kontingen_id: (toId(input.kontingen) ?? null) as number,
        kelas_id: (toId(input.kelas) ?? null) as number,
        tournament_id: tournamentId,
      },
      database,
    )
  }
  if (type === 'seni') {
    if (!findPesilatSeni(numeric, database)) return undefined
    return updatePesilatSeni(
      numeric,
      {
        nama: input.nama ?? null,
        kontingen_id: (toId(input.kontingen) ?? null) as number,
        kategori_seni_id: (toId(input.kategoriSeni) ?? null) as number,
        tournament_id: tournamentId,
      },
      database,
    )
  }
  if (!findOfficial(numeric, database)) return undefined
  return updateOfficial(
    numeric,
    {
      nama: (input.nama ?? null) as string,
      kontingen_id: toId(input.kontingen),
      jabatan_id: toId(input.jabatan),
      tournament_id: tournamentId,
    },
    database,
  )
}

/**
 * A participant already placed in a draw cannot be deleted.
 *
 * Why: `peserta_undian` rows cascade on delete, and bracket matches reference
 * those rows by id (`pertandingan.peserta_undian_id`). Deleting a drawn athlete
 * silently removes their draw slot and leaves the generated bracket incomplete.
 * Legacy ran with `foreign_keys=0`, so it left dangling rows instead. The domain
 * refuses the delete; the HTTP layer maps this to `409 CONFLICT`.
 */
export class PesertaInUseError extends Error {
  readonly type: PesertaType
  readonly id: number
  readonly dependent: string

  constructor(type: PesertaType, id: number, dependent: string) {
    super(`Peserta masih terdaftar pada data ${dependent} dan tidak dapat dihapus.`)
    this.name = 'PesertaInUseError'
    this.type = type
    this.id = id
    this.dependent = dependent
  }
}

/** Throw `PesertaInUseError` when the participant is already in a draw. */
export function assertPesertaNotInUse(
  type: PesertaType,
  id: number,
  database: Db = appDb(),
): void {
  if (type === 'tanding') {
    if (hasDrawSlot(pesertaUndian.pesilat_id, id, database)) {
      throw new PesertaInUseError(type, id, 'undian tanding')
    }
    return
  }
  if (type === 'seni') {
    if (hasDrawSlot(pesertaUndian.pesilat_seni_id, id, database)) {
      throw new PesertaInUseError(type, id, 'undian seni')
    }
    if (
      database
        .select({ id: anggotaSeni.id })
        .from(anggotaSeni)
        .where(eq(anggotaSeni.pesilat_seni_id, id))
        .limit(1)
        .get() !== undefined
    ) {
      throw new PesertaInUseError(type, id, 'anggota seni')
    }
  }
}

function hasDrawSlot(
  column: typeof pesertaUndian.pesilat_id | typeof pesertaUndian.pesilat_seni_id,
  id: number,
  database: Db,
): boolean {
  return (
    database
      .select({ id: pesertaUndian.id })
      .from(pesertaUndian)
      .where(eq(column, id))
      .limit(1)
      .get() !== undefined
  )
}

/** `PesertaController.delete` — legacy `find` + delete (missing id → 500). */
export function deletePeserta(
  type: string | null | undefined,
  id: number | string,
  database: Db = appDb(),
): boolean {
  const numeric = toId(id)
  if (numeric === null) return false
  if (type === 'tanding') {
    if (!findPesilat(numeric, database)) return false
    assertPesertaNotInUse('tanding', numeric, database)
    return deletePesilat(numeric, database)
  }
  if (type === 'seni') {
    if (!findPesilatSeni(numeric, database)) return false
    assertPesertaNotInUse('seni', numeric, database)
    return deletePesilatSeni(numeric, database)
  }
  return findOfficial(numeric, database) ? deleteOfficial(numeric, database) : false
}

/* ------------------------------------------------------------------------- */
/* Bulk groups                                                                */
/* ------------------------------------------------------------------------- */

export interface GroupSaveResult {
  /** `false` when the posted kontingen id does not resolve (legacy redirect). */
  kontingenFound: boolean
  /** Number of rows actually inserted. */
  inserted: number
}

/**
 * `PesertaController.saveGroup` — repeated `nama[]`/`kelas[]` rows for one
 * kontingen. Fixes: single string values are one row, empty `kelas` selects are
 * skipped, the inserts are awaited.
 */
export function savePesertaGroup(
  input: { kontingen?: string | number | null; nama?: FormValue; kelas?: FormValue },
  tournamentId: number,
  database: Db = appDb(),
): GroupSaveResult {
  const kontingenId = toId(input.kontingen)
  const kontingenRow = kontingenId === null ? undefined : findKontingen(kontingenId, database)
  if (!kontingenRow) return { kontingenFound: false, inserted: 0 }

  const namaList = toList(input.nama)
  const kelasList = toList(input.kelas)
  let inserted = 0

  for (let index = 0; index < namaList.length; index++) {
    const kelasId = toId(kelasList[index])
    if (kelasId === null) continue // unselected / empty select — skip the row
    const nama = namaList[index]
    if (nama === undefined) continue
    createPesilat(
      {
        nama: nama as string,
        kelas_id: kelasId,
        kontingen_id: kontingenRow.id,
        tournament_id: tournamentId,
      },
      database,
    )
    inserted++
  }

  return { kontingenFound: true, inserted }
}

/**
 * `PesertaController.saveSeniGroup` — same shape with repeated `kategori[]`.
 * The empty `kategori` select (`option selected value=""`) is validated here
 * instead of being bound as an INTEGER FK (documented crash bug).
 */
export function savePesertaSeniGroup(
  input: { kontingen?: string | number | null; nama?: FormValue; kategori?: FormValue },
  tournamentId: number,
  database: Db = appDb(),
): GroupSaveResult {
  const kontingenId = toId(input.kontingen)
  const kontingenRow = kontingenId === null ? undefined : findKontingen(kontingenId, database)
  if (!kontingenRow) return { kontingenFound: false, inserted: 0 }

  const namaList = toList(input.nama)
  const kategoriList = toList(input.kategori)
  let inserted = 0

  for (let index = 0; index < namaList.length; index++) {
    const kategoriId = toId(kategoriList[index])
    if (kategoriId === null) continue // unselected / empty select — skip the row
    if (!findKategoriSeni(kategoriId, database)) continue
    const nama = namaList[index]
    if (nama === undefined) continue
    createPesilatSeni(
      {
        nama,
        kategori_seni_id: kategoriId,
        kontingen_id: kontingenRow.id,
        tournament_id: tournamentId,
      },
      database,
    )
    inserted++
  }

  return { kontingenFound: true, inserted }
}

/* ------------------------------------------------------------------------- */
/* helpers                                                                    */
/* ------------------------------------------------------------------------- */

/** `FormValue` (`string | null | (string|null)[]`) as a positional list. */
export type FormValue = string | null | (string | null)[] | undefined

function toList(value: FormValue): (string | null)[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

function toId(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

// Silence "declared but never used" for the row-type aliases re-exported above:
// they are the public shape consumers (handlers/tests) rely on.
export type { Jabatan, Kelas, Kontingen, Official, Pesilat, PesilatSeni, KategoriSeni }
