/**
 * Compile-time contract checks for the typed API.
 *
 * `bun test` does not typecheck, so these assertions are enforced by
 * `bun run typecheck` (tsconfig includes `tests/**`). They prove that a caller
 * cannot omit a required write field, cannot smuggle an extra DTO field, and
 * that the shared zod transforms produce the server-side types.
 */
import type {
  CreateTournamentBody,
  TournamentDetail,
  TournamentDetailResponse,
  TournamentListResponse,
  TournamentWrite,
  UpdateTournamentBody,
} from '../../shared/tournament'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false
type Expect<T extends true> = T

// The validated output types (what a handler receives).
type _WriteFields = Expect<Equal<keyof TournamentWrite, 'nama' | 'tempat' | 'waktu'>>
type _WriteTempat = Expect<Equal<TournamentWrite['tempat'], string | null>>
type _WriteWaktu = Expect<Equal<TournamentWrite['waktu'], string | null>>

// Input types accept omitted optional text fields.
const minimal: CreateTournamentBody = { nama: 'Turnamen' }
const partialUpdate: UpdateTournamentBody = { tempat: null }
const list: TournamentListResponse = { data: { tournaments: [] } }

// @ts-expect-error nama is required
const missingNama: CreateTournamentBody = { tempat: 'Jakarta' }

// @ts-expect-error an unknown write field must not compile
const unknownField: CreateTournamentBody = { nama: 'X', is_active: 1 }

// @ts-expect-error is_active is the SQLite 0|1 integer, not a boolean
const badRow: TournamentListResponse = { data: { tournaments: [{ id: 1, nama: 'X', tempat: null, waktu: null, is_active: true, jadwal_generated: 0, jadwal_seni_generated: 0 }] } }

// @ts-expect-error a detail payload must include the logo/scheduling columns
const badDetail: TournamentDetailResponse = { data: { tournament: { id: 1, nama: 'X' } } }

void [minimal, partialUpdate, list, missingNama, unknownField, badRow, badDetail]
export type { TournamentDetail }
