import { asc, eq } from 'drizzle-orm'
import {
  pesertaFormSchema,
  pesertaGroupFormSchema,
  pesertaOfficialListSchema,
  pesertaSeniListSchema,
  pesertaTandingListSchema,
  type PesertaEditRow,
  type PesertaForm,
  type PesertaGroupForm,
  type PesertaGroupResult,
  type PesertaGroupWriteBody,
  type PesertaOfficialList,
  type PesertaOption,
  type PesertaResource,
  type PesertaSeniList,
  type PesertaTandingList,
  type PesertaType,
  type PesertaWriteBody,
} from '../../shared/peserta'
import { ApiError, validationError } from '../http/errors'
import { getKategoriListByType, getKelasList, getKontingenList } from './category'
import { toTournamentRow } from './tournament'
import { db as appDb, type Db } from '../db/client'
import {
  createOfficial,
  createPesilat,
  createPesilatSeni,
  deleteOfficial,
  deletePesilat,
  deletePesilatSeni,
  findJabatan,
  findKategoriSeni,
  findKelas,
  findKontingen,
  findOfficial,
  findPesilat,
  findPesilatSeni,
  listOfficialsWithRelations,
  listPesilatWithRelations,
  updateOfficial,
  updatePesilat,
  updatePesilatSeni,
} from '../db/repos'
import {
  anggotaSeni,
  pesertaUndian,
  pesilatSeni,
  type Tournament,
  type Jabatan,
  type KategoriSeni,
  type Kelas,
  type Kontingen,
  type Official,
  type Pesilat,
  type PesilatSeni,
} from '../db/schema'

interface PesilatSeniListRow extends PesilatSeni {
  kategoriSeni: KategoriSeni | null
  kontingen: Kontingen | null
}

export function getPesilatTandingList(tournamentId: number, database: Db = appDb()): ReturnType<typeof listPesilatWithRelations> {
  return listPesilatWithRelations(tournamentId, database)
}

export function getPesilatSeniList(tournamentId: number, database: Db = appDb()): PesilatSeniListRow[] {
  return database.query.pesilatSeni
    .findMany({ where: eq(pesilatSeni.tournament_id, tournamentId), orderBy: asc(pesilatSeni.id), with: { kategori_seni: true, kontingen: true } })
    .sync()
    .map(({ kategori_seni, ...row }) => ({ ...row, kategoriSeni: kategori_seni }))
}

export function getOfficialList(tournamentId: number, database: Db = appDb()): ReturnType<typeof listOfficialsWithRelations> {
  return listOfficialsWithRelations(tournamentId, database)
}

type PesertaRow = Pesilat | PesilatSeni | Official

function findPeserta(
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

interface PesertaInput {
  nama?: string | null
  kelas?: string | number | null
  kategoriSeni?: string | number | null
  jabatan?: string | number | null
  kontingen?: string | number | null
}

function createPeserta(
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

function updatePeserta(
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

class PesertaInUseError extends Error {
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

function assertPesertaNotInUse(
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

function deletePeserta(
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

type PesertaList = PesertaTandingList | PesertaSeniList | PesertaOfficialList

function toId(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function option(row: { id: number; nama: string } | null | undefined): PesertaOption | null {
  return row ? { id: row.id, nama: row.nama } : null
}

function optionList(rows: ReadonlyArray<{ id: number; nama: string }>): PesertaOption[] {
  return rows.map((row) => ({ id: row.id, nama: row.nama }))
}

function formOptions(database: Db, tournamentId: number) {
  return {
    kontingenList: optionList(getKategoriListByType('KONTINGEN', tournamentId, database)),
    kelasList: optionList(getKategoriListByType('KELAS', tournamentId, database)),
    seniList: optionList(getKategoriListByType('SENI', tournamentId, database)),
    jabatanList: optionList(getKategoriListByType('JABATAN', tournamentId, database)),
  }
}

export function listParticipants(database: Db, tournament: Tournament, type: PesertaType): PesertaList {
  const tournamentRow = toTournamentRow(tournament)
  switch (type) {
    case 'tanding':
      return pesertaTandingListSchema.parse({
        tournament: tournamentRow,
        pesilatList: getPesilatTandingList(tournament.id, database).map((row) => ({
          id: row.id,
          nama: row.nama,
          kelas: option(row.kelas),
          kontingen: option(row.kontingen),
        })),
      })
    case 'seni':
      return pesertaSeniListSchema.parse({
        tournament: tournamentRow,
        pesilatList: getPesilatSeniList(tournament.id, database).map((row) => ({
          id: row.id,
          nama: row.nama ?? null,
          kategoriSeni: option(row.kategoriSeni),
          kontingen: option(row.kontingen),
        })),
      })
    case 'official':
      return pesertaOfficialListSchema.parse({
        tournament: tournamentRow,
        officialList: getOfficialList(tournament.id, database).map((row) => ({
          id: row.id,
          nama: row.nama,
          kontingen: option(row.kontingen),
          jabatan: option(row.jabatan),
        })),
      })
  }
}

export function participantOptions(database: Db, tournament: Tournament, type: PesertaType): PesertaForm {
  return pesertaFormSchema.parse({
    tournament: toTournamentRow(tournament),
    type,
    ...formOptions(database, tournament.id),
    pesilat: null,
  })
}

export function participantForm(database: Db, tournament: Tournament, type: PesertaType, id: number): PesertaForm {
  const row = findPeserta(type, id, database)
  if (!row || row.tournament_id !== tournament.id) {
    throw new ApiError('NOT_FOUND', `Peserta tidak ditemukan: ${id}`)
  }
  return pesertaFormSchema.parse({
    tournament: toTournamentRow(tournament),
    type,
    ...formOptions(database, tournament.id),
    pesilat: editRow(row),
  })
}

export function participantGroupOptions(
  database: Db,
  tournament: Tournament,
  type: 'tanding' | 'seni',
): PesertaGroupForm {
  const tournamentRow = toTournamentRow(tournament)
  const kontingenList = optionList(getKontingenList(tournament.id, database))
  if (type === 'seni') {
    return pesertaGroupFormSchema.parse({
      tournament: tournamentRow,
      type: null,
      kontingenList,
      kategoriList: optionList(getKategoriListByType('SENI', tournament.id, database)),
    })
  }
  return pesertaGroupFormSchema.parse({
    tournament: tournamentRow,
    type: 'tanding',
    kontingenList,
    kelasList: optionList(getKelasList(tournament.id, database)),
  })
}

export function createParticipant(
  database: Db,
  tournament: Tournament,
  type: PesertaType,
  body: PesertaWriteBody,
): PesertaResource {
  assertReferences(type, body, tournament.id, database)
  const row = createPeserta(type, toDomainInput(body), tournament.id, database)
  return toResource(type, row)
}

export function updateParticipant(
  database: Db,
  tournament: Tournament,
  type: PesertaType,
  id: number,
  body: PesertaWriteBody,
): PesertaResource | null {
  const existing = findPeserta(type, id, database)
  if (!existing || existing.tournament_id !== tournament.id) return null

  // PATCH semantics: an omitted relation keeps the stored value. The domain
  // update writes every column, so merge here before validating/writing.
  const merged: PesertaWriteBody = {
    nama: body.nama,
    kontingen_id:
      body.kontingen_id === undefined ? (existing.kontingen_id ?? null) : body.kontingen_id,
    kelas_id:
      body.kelas_id === undefined
        ? ('kelas_id' in existing ? (existing.kelas_id ?? null) : null)
        : body.kelas_id,
    kategori_seni_id:
      body.kategori_seni_id === undefined
        ? ('kategori_seni_id' in existing ? (existing.kategori_seni_id ?? null) : null)
        : body.kategori_seni_id,
    jabatan_id:
      body.jabatan_id === undefined
        ? ('jabatan_id' in existing ? (existing.jabatan_id ?? null) : null)
        : body.jabatan_id,
  }

  assertReferences(type, merged, tournament.id, database)
  const row = updatePeserta(type, id, toDomainInput(merged), tournament.id, database)
  return row ? toResource(type, row) : null
}

export function deleteParticipant(database: Db, tournament: Tournament, type: PesertaType, id: number): boolean {
  const existing = findPeserta(type, id, database)
  if (!existing || existing.tournament_id !== tournament.id) return false
  try {
    return deletePeserta(type, id, database)
  } catch (error) {
    if (error instanceof PesertaInUseError) {
      throw new ApiError('CONFLICT', error.message)
    }
    throw error
  }
}

export function createParticipantGroup(
  database: Db,
  tournament: Tournament,
  type: 'tanding' | 'seni',
  body: PesertaGroupWriteBody,
): PesertaGroupResult {
  requireOwnedMaster('kontingen_id', body.kontingen_id, tournament.id, database)

  const itemField = type === 'tanding' ? 'kelas_id' : 'kategori_seni_id'
  body.members.forEach((member, index) => {
    const itemId = type === 'tanding' ? member.kelas_id : member.kategori_seni_id
    if (itemId === null || itemId === undefined) {
      throw validationError(`members/${index}/${itemField}`, 'Wajib dipilih.')
    }
    requireOwnedMaster(itemField, itemId, tournament.id, database, `members/${index}/${itemField}`)
  })

  const created = database.transaction((tx) =>
    body.members.map((member) =>
      createPeserta(
        type,
        {
          nama: member.nama,
          kontingen: body.kontingen_id,
          kelas: member.kelas_id ?? null,
          kategoriSeni: member.kategori_seni_id ?? null,
        },
        tournament.id,
        tx,
      ),
    ),
  )

  return {
    inserted: created.length,
    participants: created.map((row) => ({ id: row.id, nama: row.nama ?? null })),
  }
}

function editRow(row: PesertaRow): PesertaEditRow {
  return {
    id: row.id,
    nama: row.nama ?? null,
    kontingen_id: row.kontingen_id ?? null,
    kelas_id: 'kelas_id' in row ? row.kelas_id : null,
    kategori_seni_id: 'kategori_seni_id' in row ? row.kategori_seni_id : null,
    jabatan_id: 'jabatan_id' in row ? row.jabatan_id : null,
  }
}

function toDomainInput(body: PesertaWriteBody) {
  return {
    nama: body.nama,
    kontingen: body.kontingen_id ?? null,
    kelas: body.kelas_id ?? null,
    kategoriSeni: body.kategori_seni_id ?? null,
    jabatan: body.jabatan_id ?? null,
  }
}

function assertReferences(
  type: PesertaType,
  body: PesertaWriteBody,
  tournamentId: number,
  database: Db,
): void {
  if (type === 'tanding' || type === 'seni') {
    if (body.kontingen_id === null || body.kontingen_id === undefined) {
      throw validationError('kontingen_id', 'Kontingen wajib dipilih.')
    }
  }

  if (body.kontingen_id !== null && body.kontingen_id !== undefined) {
    requireOwnedMaster('kontingen_id', body.kontingen_id, tournamentId, database)
  }

  if (type === 'tanding') {
    if (body.kelas_id === null || body.kelas_id === undefined) {
      throw validationError('kelas_id', 'Kelas wajib dipilih.')
    }
    requireOwnedMaster('kelas_id', body.kelas_id, tournamentId, database)
  }

  if (type === 'seni') {
    if (body.kategori_seni_id === null || body.kategori_seni_id === undefined) {
      throw validationError('kategori_seni_id', 'Kategori seni wajib dipilih.')
    }
    requireOwnedMaster('kategori_seni_id', body.kategori_seni_id, tournamentId, database)
  }

  if (body.jabatan_id !== null && body.jabatan_id !== undefined) {
    requireOwnedMaster('jabatan_id', body.jabatan_id, tournamentId, database)
  }
}

function requireOwnedMaster(
  field: string,
  id: number,
  tournamentId: number,
  database: Db,
  errorField: string = field,
): void {
  const row = findMaster(field, id, database)
  if (!row || row.tournament_id !== tournamentId) {
    throw validationError(errorField, 'Data tidak ditemukan pada turnamen ini.')
  }
}

function findMaster(
  field: string,
  id: number,
  database: Db,
): { tournament_id: number | null } | undefined {
  switch (field) {
    case 'kontingen_id':
      return findKontingen(id, database)
    case 'kelas_id':
      return findKelas(id, database)
    case 'kategori_seni_id':
      return findKategoriSeni(id, database)
    case 'jabatan_id':
      return findJabatan(id, database)
    default:
      return undefined
  }
}

function toResource(type: PesertaType, row: PesertaRow): PesertaResource {
  return {
    id: row.id,
    type,
    nama: row.nama ?? null,
    kontingen_id: row.kontingen_id ?? null,
    kelas_id: 'kelas_id' in row ? (row.kelas_id ?? null) : null,
    kategori_seni_id: 'kategori_seni_id' in row ? (row.kategori_seni_id ?? null) : null,
    jabatan_id: 'jabatan_id' in row ? (row.jabatan_id ?? null) : null,
  }
}

export type { Jabatan, Kelas, Kontingen, Official, Pesilat, PesilatSeni, KategoriSeni }
