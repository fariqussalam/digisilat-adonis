/**
 * Tanding live-screen loaders (`GET /api/v2/screens/tanding/...`).
 *
 * Thin `deps → data` functions in the pattern of `screens/tournaments.ts`: the
 * domain composers resolve everything server-side and URL-scoped (match, venue,
 * tournament header, `for_printed`, one fresh `data-pertandingan` payload);
 * live scoring/round/timer changes are **only** delivered by socket events, so
 * these loaders never poll.
 *
 * Error mapping mirrors `TandingController.gelanggang` / `.halaman`:
 *  - no active tournament → `NOT_FOUND` (the legacy GET redirected to
 *    `/tournament`; a JSON loader cannot redirect, the screen renders a notice),
 *  - unknown `:halaman` → `NOT_FOUND` (legacy interpolated the raw segment),
 *  - no running match → `NOT_FOUND` (legacy template null-dereferenced).
 *
 * `currentUrl` is the same-origin path the dewan PDF form appends
 * `?for_printed=1` to; it is rebuilt from the URL params instead of the request
 * URL so the loader stays pure and unit-testable.
 */
import { eq } from 'drizzle-orm'
import { db as appDb, type Db } from '../../db/client'
import { tournament } from '../../db/schema'
import {
  TANDING_HALAMAN_LIST,
  TANDING_HALAMAN_NAMES,
  getTandingGelanggangPage,
  getTandingHalamanData,
  getTandingMatchData,
} from '../../domain/tanding-live'
import {
  tandingGelanggangScreenSchema,
  tandingHalamanNameSchema,
  tandingHalamanScreenSchema,
  type LiveTournamentHeader,
  type RequestParams,
  type TandingGelanggangScreen,
  type TandingHalamanName,
  type TandingHalamanScreen,
} from '../../../shared/live'
import { ApiError } from '../errors'

/** The active tournament header, or `null` (same predicate as the middleware). */
function activeTournament(database?: Db): LiveTournamentHeader | null {
  const row = (database ?? appDb())
    .select({
      id: tournament.id,
      nama: tournament.nama,
      tempat: tournament.tempat,
      waktu: tournament.waktu,
      logo_1: tournament.logo_1,
      logo_2: tournament.logo_2,
    })
    .from(tournament)
    .where(eq(tournament.is_active, 1))
    .get()
  return row ?? null
}

function requireTournament(database?: Db): LiveTournamentHeader {
  const row = activeTournament(database)
  if (!row) {
    throw new ApiError('NOT_FOUND', 'Belum ada turnamen aktif. Aktifkan turnamen terlebih dahulu.')
  }
  return row
}

function requireNomor(nomor: string | null): string {
  const value = nomor?.trim()
  if (!value) throw new ApiError('BAD_REQUEST', 'Parameter nomor_gelanggang wajib diisi.')
  return value
}

function currentUrl(nomor: string, halaman?: TandingHalamanName): string {
  const base = `/tanding/gelanggang/${encodeURIComponent(nomor)}`
  return halaman ? `${base}/${halaman}` : base
}

/** `TandingController.gelanggang` — the operator (gelanggang) screen payload. */
export function loadTandingGelanggangScreen(
  nomor: string | null,
  database?: Db,
): TandingGelanggangScreen {
  const nomorGelanggang = requireNomor(nomor)
  const header = requireTournament(database)
  const page = getTandingGelanggangPage(nomorGelanggang, header.id, database)

  return tandingGelanggangScreenSchema.parse({
    role: 'admin',
    nomor_gelanggang: page.nomor_gelanggang,
    tournament: header,
    halaman: TANDING_HALAMAN_LIST.map((entry) => ({
      name: entry.name,
      label: entry.label,
      slug: entry.name.toLowerCase(),
    })),
    pertandinganList: page.pertandinganList.map(({ version: _version, ...row }) => row),
    pertandinganAktif: page.pertandinganAktif
      ? (({ version: _version, ...row }) => row)(page.pertandinganAktif)
      : null,
    currentUrl: currentUrl(page.nomor_gelanggang),
  })
}

/** `TandingController.halaman` — one of the four arena role screens. */
export function loadTandingHalamanScreen(
  nomor: string | null,
  halamanRaw: string | null,
  requestParams: RequestParams = {},
  database?: Db,
): TandingHalamanScreen {
  const nomorGelanggang = requireNomor(nomor)
  const halaman = (halamanRaw ?? '').trim().toLowerCase()
  if (!TANDING_HALAMAN_NAMES.has(halaman)) {
    throw new ApiError('NOT_FOUND', `Halaman tidak ditemukan: ${halamanRaw ?? ''}`)
  }
  const role: TandingHalamanName = tandingHalamanNameSchema.parse(halaman)

  const header = requireTournament(database)
  const pertandingan = getTandingHalamanData(nomorGelanggang, header.id, database)
  if (!pertandingan) {
    throw new ApiError(
      'NOT_FOUND',
      `Tidak ada pertandingan yang berjalan di gelanggang ${nomorGelanggang}.`,
    )
  }

  // `for_printed` is truthy in the Edge template for any non-empty value
  // (`@if(!request_params.for_printed)`), so `"0"` also hides the actions.
  const forPrinted = Boolean(requestParams.for_printed)

  return tandingHalamanScreenSchema.parse({
    role,
    nomor_gelanggang: nomorGelanggang,
    tournament: header,
    pertandingan: (({ version: _version, ...row }) => row)(pertandingan),
    request_params: requestParams,
    forPrinted,
    initialPayload: getTandingMatchData(pertandingan.id, database),
    currentUrl: currentUrl(nomorGelanggang, role),
  })
}
