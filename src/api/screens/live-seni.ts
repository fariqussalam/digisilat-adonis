/**
 * Seni live-screen loaders for `/api/v2/screens/seni/*`.
 *
 * Pure `params → DTO` functions in the same style as `screens/kategori.ts`:
 * the active tournament row, the domain page resolver and the frozen payload
 * composer do the work; this module only projects the legacy view locals into
 * validated DTOs. The zod schemas in `shared/live-seni.ts` are the contract, so
 * an unexpected row shape fails here instead of leaking to a screen.
 *
 * Resolution mirrors `SeniController`:
 *
 * - no active tournament → `NOT_FOUND` (the Edge handlers redirect to
 *   `/tournament`; a JSON loader cannot, so the SPA renders the same link);
 * - unknown `:halaman` → `NOT_FOUND` (same whitelist as `seni.ts:181-182`);
 * - a pool with neither a running nor a just-published match → `NOT_FOUND`
 *   (legacy 500, documented deviation 7);
 * - `currentUrl` is the **SPA page path** so the dewan PDF button can post
 *   `printed_url = currentUrl + "?for_printed=1"` exactly like the Edge view.
 */
import { eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { db as appDb } from '../../db/client'
import { tournament as tournamentTable } from '../../db/schema'
import type { KategoriSeni, Kontingen, PesilatSeni } from '../../db/schema'
import { findTournamentById } from '../../domain/tournament'
import {
  SENI_HALAMAN_LIST,
  SENI_HALAMAN_NAMES,
  getSeniPageData,
  getSeniPoolData,
  type SeniScheduleRow as DomainScheduleRow,
} from '../../domain/jadwal-seni'
import { composeLivePayload, type TipeSeni } from '../../domain/seni-live'
import {
  seniHalamanScreenSchema,
  seniPoolScreenSchema,
  type SeniHalamanScreen,
  type SeniPoolScreen,
  type SeniScheduleRow,
  type SeniTournamentHeader,
} from '../../../shared/live-seni'
import { ApiError } from '../errors'

/** The active tournament row id, or `null` (same predicate as the middleware). */
function activeTournamentId(database?: Db): number | null {
  const row = (database ?? appDb())
    .select({ id: tournamentTable.id })
    .from(tournamentTable)
    .where(eq(tournamentTable.is_active, 1))
    .get()
  return row?.id ?? null
}

function requireTournamentId(database?: Db): number {
  const tournamentId = activeTournamentId(database)
  if (tournamentId === null) {
    throw new ApiError('NOT_FOUND', 'Belum ada turnamen aktif. Aktifkan turnamen terlebih dahulu.')
  }
  return tournamentId
}

function projectTournament(tournamentId: number, database?: Db): SeniTournamentHeader | null {
  const row = findTournamentById(tournamentId, database)
  if (!row) return null
  return {
    id: row.id,
    nama: row.nama,
    tempat: row.tempat,
    waktu: row.waktu,
    logo_1: row.logo_1,
    logo_2: row.logo_2,
  }
}

function projectKategori(row: KategoriSeni | null): SeniScheduleRow['kategori'] {
  if (!row) return null
  return { id: row.id, nama: row.nama, jenis: row.jenis }
}

function projectRelation(row: { id: number; nama: string | null } | PesilatSeni | Kontingen | null): {
  id: number
  nama: string | null
} | null {
  if (!row) return null
  return { id: row.id, nama: row.nama }
}

/** Project one domain schedule row into the legacy render shape. */
function projectRow(row: DomainScheduleRow): SeniScheduleRow {
  return {
    id: row.id,
    nomor_pool: row.nomor_pool,
    nomor_penampil: row.nomor_penampil,
    tanggal_pertandingan: row.tanggal_pertandingan,
    skor_akhir: row.skor_akhir,
    kategori: projectKategori(row.kategori),
    pesilat: projectRelation(row.pesilat),
    kontingen: projectRelation(row.kontingen),
    status: { name: row.status.name, value: row.status.value },
  }
}

/** `GET /api/v2/screens/seni/pool/:nomor` — admin pool page. */
export function loadSeniPoolScreen(nomorPool: string, database?: Db): SeniPoolScreen {
  const tournamentId = requireTournamentId(database)
  const { pertandinganList, pertandinganAktif } = getSeniPoolData(nomorPool, tournamentId, database)

  return seniPoolScreenSchema.parse({
    role: 'admin',
    nomor_pool: nomorPool,
    tournament: projectTournament(tournamentId, database),
    halaman: SENI_HALAMAN_LIST.map((entry) => ({ name: entry.name, label: entry.label })),
    pertandinganList: pertandinganList.map(projectRow),
    pertandinganAktif: pertandinganAktif ? projectRow(pertandinganAktif) : null,
    currentUrl: `/seni/pool/${nomorPool}`,
  })
}

function requestFlag(request: Request | undefined, name: string): boolean {
  if (!request) return false
  const value = new URL(request.url).searchParams.get(name)
  // Legacy Edge `@if(request_params.for_printed)` treats any non-empty string,
  // including "0", as truthy. Keep that exact predicate.
  return typeof value === 'string' && value.length > 0
}

/** `GET /api/v2/screens/seni/pool/:nomor/:halaman` — role screen. */
export function loadSeniHalamanScreen(
  nomorPool: string,
  halaman: string,
  database?: Db,
  request?: Request,
): SeniHalamanScreen {
  const tournamentId = requireTournamentId(database)

  const role = halaman.toLowerCase()
  if (!SENI_HALAMAN_NAMES.has(role)) {
    throw new ApiError('NOT_FOUND', `Halaman seni tidak dikenal: ${halaman}`)
  }

  const page = getSeniPageData(nomorPool, tournamentId, database)
  if (!page) {
    throw new ApiError('NOT_FOUND', `Tidak ada pertandingan berjalan di pool ${nomorPool}.`)
  }

  const tipe: TipeSeni = page.tipe
  const completePayload = composeLivePayload(page.pertandingan.id, database)
  // The public display must not receive unpublished judge cards in its loader.
  const initialPayload = role === 'display' && completePayload && !completePayload.skor_akhir
    ? { ...completePayload, dewanJuri: undefined }
    : completePayload

  return seniHalamanScreenSchema.parse({
    role,
    nomor_pool: nomorPool,
    tipe,
    pertandingan: projectRow(page.pertandingan),
    tournament: projectTournament(tournamentId, database),
    forPrinted: requestFlag(request, 'for_printed'),
    initialPayload,
    currentUrl: `/seni/pool/${nomorPool}/${role}`,
  })
}
