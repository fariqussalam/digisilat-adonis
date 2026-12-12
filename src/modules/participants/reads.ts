/**
 * Peserta screen loaders (`docs/ADMIN_PORT_SPEC.md` §5).
 *
 * One pure `deps → DTO` function per screen, exactly like
 * `src/api/screens/tournaments.ts`: the same domain functions the Edge handlers
 * call (`getPesilatTandingList`, `getPesilatSeniList`, `getOfficialList`,
 * `findPeserta`, `getKategoriListByType`), the same order, then a zod parse so
 * an unexpected row shape fails here instead of leaking to the SPA.
 *
 * The active tournament is resolved with `findActiveTournament` against the
 * injected `database` (the HTTP helper opens its own handle), and returned in
 * the payload as `null` when absent so the screens can redirect to
 * `/tournament` — the React equivalent of `requireTournament`.
 */
import {
  pesertaFormSchema,
  pesertaGroupFormSchema,
  pesertaOfficialListSchema,
  pesertaSeniListSchema,
  pesertaTandingListSchema,
  pesertaTypeSchema,
  type PesertaEditRow,
  type PesertaForm,
  type PesertaGroupForm,
  type PesertaOfficialList,
  type PesertaOption,
  type PesertaSeniList,
  type PesertaTandingList,
  type PesertaType,
} from '../../../shared/peserta'
import { tournamentRowSchema } from '../../../shared/tournament'
import type { Db } from '../../db/client'
import { findActiveTournament } from '../../db/repos'
import type { Tournament } from '../../db/schema'
import { getKategoriListByType, getKelasList, getKontingenList } from '../../domain/kategori'
import {
  findPeserta,
  getOfficialList,
  getPesilatSeniList,
  getPesilatTandingList,
  type PesertaRow,
} from '../../domain/peserta'
import { ApiError } from '../../api/errors'

/* ------------------------------------------------------------------------- */
/* helpers                                                                    */
/* ------------------------------------------------------------------------- */

/** The tournament row the Edge layout/badge would see, or `null`. */
function tournamentDto(row: Tournament | undefined) {
  if (!row) return null
  return tournamentRowSchema.parse({
    id: row.id,
    nama: row.nama,
    tempat: row.tempat,
    waktu: row.waktu,
    is_active: row.is_active,
    jadwal_generated: row.jadwal_generated,
    jadwal_seni_generated: row.jadwal_seni_generated,
  })
}

/** `{id, nama}` from any master row (`Kontingen`/`Kelas`/`KategoriSeni`/`Jabatan`). */
function option(row: { id: number; nama: string } | null | undefined): PesertaOption | null {
  return row ? { id: row.id, nama: row.nama } : null
}

function optionList(rows: ReadonlyArray<{ id: number; nama: string }>): PesertaOption[] {
  return rows.map((row) => ({ id: row.id, nama: row.nama }))
}

/** The legacy `type` path segment, validated (400 instead of the Edge `else`). */
function parsePesertaType(raw: string | null | undefined): PesertaType {
  const parsed = pesertaTypeSchema.safeParse(raw)
  if (!parsed.success) {
    throw new ApiError('BAD_REQUEST', `Tipe peserta tidak valid: ${String(raw ?? '')}`)
  }
  return parsed.data
}

/** The edit-form projection of any of the three row types. */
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

/* ------------------------------------------------------------------------- */
/* Lists (§5.1)                                                               */
/* ------------------------------------------------------------------------- */

export function loadPesertaTandingScreen(database?: Db): PesertaTandingList {
  const active = findActiveTournament(database)
  const rows = active ? getPesilatTandingList(active.id, database) : []

  return pesertaTandingListSchema.parse({
    tournament: tournamentDto(active),
    pesilatList: rows.map((row) => ({
      id: row.id,
      nama: row.nama,
      kelas: option(row.kelas),
      kontingen: option(row.kontingen),
    })),
  })
}

export function loadPesertaSeniScreen(database?: Db): PesertaSeniList {
  const active = findActiveTournament(database)
  const rows = active ? getPesilatSeniList(active.id, database) : []

  return pesertaSeniListSchema.parse({
    tournament: tournamentDto(active),
    pesilatList: rows.map((row) => ({
      id: row.id,
      nama: row.nama ?? null,
      kategoriSeni: option(row.kategoriSeni),
      kontingen: option(row.kontingen),
    })),
  })
}

export function loadPesertaOfficialScreen(database?: Db): PesertaOfficialList {
  const active = findActiveTournament(database)
  const rows = active ? getOfficialList(active.id, database) : []

  return pesertaOfficialListSchema.parse({
    tournament: tournamentDto(active),
    officialList: rows.map((row) => ({
      id: row.id,
      nama: row.nama,
      kontingen: option(row.kontingen),
      jabatan: option(row.jabatan),
    })),
  })
}

/** Any of the three list payloads (discriminated by the requested `:type`). */
export type PesertaList = PesertaTandingList | PesertaSeniList | PesertaOfficialList

/**
 * `GET /api/v2/screens/peserta/list/:type` — dispatch to the loader whose
 * payload the Edge view of that type rendered. Unknown types are a 400.
 */
export function loadPesertaListScreen(type: string | null | undefined, database?: Db): PesertaList {
  switch (parsePesertaType(type)) {
    case 'tanding':
      return loadPesertaTandingScreen(database)
    case 'seni':
      return loadPesertaSeniScreen(database)
    case 'official':
      return loadPesertaOfficialScreen(database)
  }
}

/* ------------------------------------------------------------------------- */
/* Create/edit form (§5.2 / §5.3)                                             */
/* ------------------------------------------------------------------------- */

/** Query shape of `GET /api/v2/screens/peserta-form`. */
export interface PesertaFormQuery {
  readonly type: string | null
  readonly id: string | null
}

export function loadPesertaFormScreen(query: PesertaFormQuery, database?: Db): PesertaForm {
  const type = parsePesertaType(query.type)
  const active = findActiveTournament(database)
  const tournamentId = active?.id ?? null

  const options =
    tournamentId === null
      ? { kontingenList: [], kelasList: [], seniList: [], jabatanList: [] }
      : {
          kontingenList: optionList(getKategoriListByType('KONTINGEN', tournamentId, database)),
          kelasList: optionList(getKategoriListByType('KELAS', tournamentId, database)),
          seniList: optionList(getKategoriListByType('SENI', tournamentId, database)),
          jabatanList: optionList(getKategoriListByType('JABATAN', tournamentId, database)),
        }

  let pesilat: PesertaEditRow | null = null
  if (query.id !== null && query.id !== '') {
    const row = findPeserta(type, query.id, database)
    if (!row || row.tournament_id !== tournamentId) {
      throw new ApiError('NOT_FOUND', `Peserta tidak ditemukan: ${query.id}`)
    }
    pesilat = editRow(row)
  }

  return pesertaFormSchema.parse({
    tournament: tournamentDto(active),
    type,
    ...options,
    pesilat,
  })
}

/* ------------------------------------------------------------------------- */
/* Bulk (group) forms (§5.4 / §5.5)                                           */
/* ------------------------------------------------------------------------- */

/** Query shape of `GET /api/v2/screens/peserta-group-form`. */
export interface PesertaGroupFormQuery {
  readonly type: string | null
}

export function loadPesertaGroupFormScreen(
  query: PesertaGroupFormQuery,
  database?: Db,
): PesertaGroupForm {
  const active = findActiveTournament(database)
  const tournamentId = active?.id ?? null
  const kontingenList =
    tournamentId === null ? [] : optionList(getKontingenList(tournamentId, database))

  if (query.type === 'seni') {
    return pesertaGroupFormSchema.parse({
      tournament: tournamentDto(active),
      type: null,
      kontingenList,
      kategoriList:
        tournamentId === null
          ? []
          : optionList(getKategoriListByType('SENI', tournamentId, database)),
    })
  }

  if (query.type !== 'tanding') {
    throw new ApiError('BAD_REQUEST', `Tipe grup peserta tidak valid: ${String(query.type ?? '')}`)
  }

  return pesertaGroupFormSchema.parse({
    tournament: tournamentDto(active),
    type: 'tanding',
    kontingenList,
    kelasList: tournamentId === null ? [] : optionList(getKelasList(tournamentId, database)),
  })
}
