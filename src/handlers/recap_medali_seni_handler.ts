import { ApiError } from '../modules/errors'

/** The seni medal recap never existed in the old app; the API answers 501 on purpose. */
const REKAP_MEDALI_SENI_NOT_IMPLEMENTED =
  'Rekap medali seni belum tersedia: tampilan ini tidak pernah ada pada aplikasi lama (HTTP 501).'

/** GET /api/turnamen/:tid/recaps/medali-seni */
export function recapMedaliSeniHandler(): never {
  throw new ApiError('INTERNAL', REKAP_MEDALI_SENI_NOT_IMPLEMENTED, 501)
}
