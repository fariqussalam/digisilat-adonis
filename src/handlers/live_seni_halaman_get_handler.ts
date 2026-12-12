import { ApiError } from '../modules/errors'
import type { TournamentContext } from '../routes/context'
import { buildSeniHalamanScreen } from '../service/seni'
import { SENI_HALAMAN_NAMES, getSeniPageData } from '../service/schedule-seni'

/** GET /api/turnamen/:tid/live/seni/pools/:nomor/:halaman — dewan, display, juri or timer screen. */
export function liveSeniHalamanGetHandler({ db, tournament, params, request }: TournamentContext & { params: { nomor: string; halaman: string }; request: Request }) {
  const role = params.halaman.toLowerCase()
  if (!SENI_HALAMAN_NAMES.has(role)) {
    throw new ApiError('NOT_FOUND', `Halaman seni tidak dikenal: ${params.halaman}`)
  }

  const page = getSeniPageData(params.nomor, tournament.id, db)
  if (!page) {
    throw new ApiError('NOT_FOUND', `Tidak ada pertandingan berjalan di pool ${params.nomor}.`)
  }

  // Legacy Edge `@if(request_params.for_printed)` treats any non-empty string, including "0", as truthy.
  const forPrinted = (new URL(request.url).searchParams.get('for_printed') ?? '').length > 0
  return { data: buildSeniHalamanScreen(db, tournament, params.nomor, role, page, forPrinted) }
}
