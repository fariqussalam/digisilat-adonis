/**
 * Official port — the `Official` slice of `PesilatService` /
 * `PesertaController` (legacy has no `OfficialController`; officials are
 * managed through `/peserta/official` and the `type=official` form).
 *
 * This module is a thin, explicit facade over `src/domain/peserta.ts` so the
 * official CRUD has a stable import surface of its own:
 *
 *  - list page: `officialList` = rows + `jabatan` + `kontingen`
 *    (`PesilatService.getOfficialList`),
 *  - create/edit/update/delete mirror the peserta actions with
 *    `nama/jabatan/kontingen` (legacy `typeProps.official`),
 *  - `jabatan` masters are created/renamed from `/kategori` (see
 *    `src/domain/kategori.ts`, `JABATAN` type).
 */
export {
  getOfficialList,
  getPesilatTandingList,
  createPeserta,
  updatePeserta,
  deletePeserta,
  findPeserta,
  pesertaTypeProps,
  isPesertaFormType,
} from './peserta'

import type { OfficialWithRelations } from '../db/repos'

export type { PesertaRow, PesertaInput, PesertaType } from './peserta'
export type { OfficialWithRelations }
