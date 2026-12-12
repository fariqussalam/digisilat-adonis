/**
 * Typed recap reads.
 *
 *   GET /api/recaps/juara        one four-row block per class with a match
 *   GET /api/recaps/medali       medal matrix per kontingen/class
 *   GET /api/recaps/medali-seni  documented 501 (the legacy view never existed)
 *
 * The loaders are the same ones the `/api/v2/screens/rekap-*` compatibility
 * routes use, so the DTO and the domain's winner/medal calculations cannot
 * drift. Reads are GETs and need no CSRF token.
 */
import { Elysia } from 'elysia'
import {
  REKAP_MEDALI_SENI_NOT_IMPLEMENTED,
  loadRekapJuaraScreen,
  loadRekapMedaliScreen,
} from '../../api/screens/rekap'
import { rekapJuaraResponseSchema, rekapMedaliResponseSchema } from '../../../shared/jadwal'
import type { Db } from '../../db/client'
import { db as appDb } from '../../db/client'
import { ApiError } from '../../api/errors'

export interface RecapsModuleOptions {
  readonly database?: () => Db
}

export function createRecapsModule(options: RecapsModuleOptions = {}) {
  const getDatabase = options.database ?? (() => appDb())
  const database = (): Db | undefined => {
    const handle = getDatabase()
    if (!handle) throw new Error('recaps API: database accessor returned no handle')
    return handle
  }

  return new Elysia({ prefix: '/recaps', name: 'api.recaps' })
    .get('/juara', () => ({ data: loadRekapJuaraScreen(database()) }), {
      response: rekapJuaraResponseSchema,
    })
    .get('/medali', () => ({ data: loadRekapMedaliScreen(database()) }), {
      response: rekapMedaliResponseSchema,
    })
    .get(
      '/medali-seni',
      () => {
        throw new ApiError('INTERNAL', REKAP_MEDALI_SENI_NOT_IMPLEMENTED, 501)
      },
      { response: rekapMedaliResponseSchema },
    )
}
