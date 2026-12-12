/**
 * Participants API service — typed surface over `src/domain/peserta.ts`.
 *
 * The domain functions already implement the legacy controller's three branches
 * (`tanding`, `seni`, `official`) and the documented crash fixes. This layer adds
 * what an HTTP client needs and the frozen forms could only express implicitly:
 *
 *   - the active tournament is resolved server-side (writes are `409` without one),
 *   - every referenced kontingen/kelas/kategori/jabatan must belong to that
 *     tournament, otherwise the offending field is a `422` error,
 *   - tanding requires kelas + kontingen; seni requires kategori + kontingen;
 *     official allows an empty kontingen/jabatan (nullable columns),
 *   - bulk group insert runs in ONE transaction and reports the member index on
 *     a validation failure.
 *
 * Reads reuse the existing screen loaders (`src/api/screens/peserta.ts`) so the
 * list/form DTOs stay identical while the URL moves under `/api/participants`.
 */
import type { Db } from '../../db/client'
import type { Tournament } from '../../db/schema'
import {
  findActiveTournament,
  findJabatan,
  findKategoriSeni,
  findKelas,
  findKontingen,
} from '../../db/repos'
import {
  PesertaInUseError,
  createPeserta,
  deletePeserta,
  findPeserta,
  updatePeserta,
  type PesertaRow,
} from '../../domain/peserta'
import {
  loadPesertaFormScreen,
  loadPesertaListScreen,
  type PesertaList,
} from './reads'
import {
  pesertaFormSchema,
  type PesertaForm,
  type PesertaGroupResult,
  type PesertaGroupWriteBody,
  type PesertaResource,
  type PesertaType,
  type PesertaWriteBody,
} from '../../../shared/peserta'
import { ApiError } from '../../api/errors'

/** The active tournament, or `409` when setup has not chosen one yet. */
export function requireActiveTournament(database: Db): Tournament {
  const active = findActiveTournament(database)
  if (!active) throw new ApiError('CONFLICT', 'Belum ada turnamen aktif.')
  return active
}

/* ------------------------------------------------------------------------- */
/* Reads                                                                      */
/* ------------------------------------------------------------------------- */

export function listParticipants(type: PesertaType, database: Db): PesertaList {
  return loadPesertaListScreen(type, database)
}

/** Create-form payload (`pesilat: null`) with the active tournament's options. */
export function participantOptions(type: PesertaType, database: Db): PesertaForm {
  return pesertaFormSchema.parse(loadPesertaFormScreen({ type, id: null }, database))
}

/** Edit-form payload; a missing row is `404` (from the loader). */
export function participantForm(type: PesertaType, id: number, database: Db): PesertaForm {
  return loadPesertaFormScreen({ type, id: String(id) }, database)
}

/* ------------------------------------------------------------------------- */
/* Writes                                                                     */
/* ------------------------------------------------------------------------- */

export function createParticipant(
  type: PesertaType,
  database: Db,
  body: PesertaWriteBody,
): PesertaResource {
  const active = requireActiveTournament(database)
  assertReferences(type, body, active.id, database)

  const row = createPeserta(type, toDomainInput(body), active.id, database)
  return toResource(type, row)
}

/** `null` when the row is missing or belongs to another tournament. */
export function updateParticipant(
  type: PesertaType,
  id: number,
  database: Db,
  body: PesertaWriteBody,
): PesertaResource | null {
  const active = requireActiveTournament(database)
  const existing = findPeserta(type, id, database)
  if (!existing || existing.tournament_id !== active.id) return null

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

  assertReferences(type, merged, active.id, database)
  const row = updatePeserta(type, id, toDomainInput(merged), active.id, database)
  return row ? toResource(type, row) : null
}

/** `false` when the row is missing or belongs to another tournament. */
export function deleteParticipant(type: PesertaType, id: number, database: Db): boolean {
  const active = requireActiveTournament(database)
  const existing = findPeserta(type, id, database)
  if (!existing || existing.tournament_id !== active.id) return false
  try {
    return deletePeserta(type, id, database)
  } catch (error) {
    if (error instanceof PesertaInUseError) {
      throw new ApiError('CONFLICT', error.message)
    }
    throw error
  }
}

/**
 * Bulk-create one kontingen's members in one transaction.
 *
 * All validation happens before the transaction, so a bad member never leaves a
 * half-inserted group. The error names the member index:
 * `fields['members/2/kelas_id']`.
 */
export function createParticipantGroup(
  type: 'tanding' | 'seni',
  database: Db,
  body: PesertaGroupWriteBody,
): PesertaGroupResult {
  const active = requireActiveTournament(database)

  requireOwnedMaster('kontingen_id', body.kontingen_id, active.id, database)

  const itemField = type === 'tanding' ? 'kelas_id' : 'kategori_seni_id'
  body.members.forEach((member, index) => {
    const itemId = type === 'tanding' ? member.kelas_id : member.kategori_seni_id
    if (itemId === null || itemId === undefined) {
      throw validationError(`members/${index}/${itemField}`, 'Wajib dipilih.')
    }
    requireOwnedMaster(itemField, itemId, active.id, database, `members/${index}/${itemField}`)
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
        active.id,
        tx,
      ),
    ),
  )

  return {
    inserted: created.length,
    participants: created.map((row) => ({ id: row.id, nama: row.nama ?? null })),
  }
}

/* ------------------------------------------------------------------------- */
/* validation / projection                                                    */
/* ------------------------------------------------------------------------- */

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
    throw validationError(errorField, 'Data tidak ditemukan pada turnamen aktif.')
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

function validationError(field: string, message: string): ApiError {
  return new ApiError('VALIDATION', 'Data permintaan tidak valid.', 422, { [field]: [message] })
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
