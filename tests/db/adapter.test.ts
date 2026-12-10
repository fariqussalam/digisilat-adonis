/**
 * Verification-adapter entry points.
 *
 * `scripts/verify/service-parity.ts` imports `src/db/repos.ts` directly and
 * resolves these names by alias/arity:
 *   listKategori(tournamentId), listKelas/Kontingen/KategoriSeni(tournamentId),
 *   getRekapJuara(kelasId, tournamentId), tandingPayload(id), seniPayload(id).
 * These tests pin the shape those fixtures expect.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { deepStrictEqual } from 'node:assert'
import { openDatabase, type DatabaseHandle } from '../../src/db/client'
import {
  getRekapJuara,
  listKategori,
  listKategoriSeni,
  listKelas,
  listKontingen,
  listTournaments,
} from '../../src/db/repos'
import { seniPayload } from '../../src/domain/payloads/seni'
import { tandingPayload } from '../../src/domain/payloads/tanding'
import { importSeedIntoTemp, serviceFixture, type TempImport } from './helpers'

let imported: TempImport
let handle: DatabaseHandle

beforeAll(() => {
  imported = importSeedIntoTemp()
  handle = openDatabase(imported.dbFile)
})

afterAll(() => {
  handle.client.close()
  imported.close()
})

describe('service-parity adapter — list fixtures', () => {
  it('listTournaments() deep-equals tournament-list', () => {
    deepStrictEqual(listTournaments(handle.db), serviceFixture('tournament-list'))
  })

  it('listKelas(5) deep-equals kelas-list', () => {
    deepStrictEqual(listKelas(5, handle.db), serviceFixture('kelas-list'))
  })

  it('listKontingen(5) deep-equals kontingen-list', () => {
    deepStrictEqual(listKontingen(5, handle.db), serviceFixture('kontingen-list'))
  })

  it('listKategori(5) deep-equals the aggregated kategori-list shape', () => {
    deepStrictEqual(listKategori(5, handle.db), serviceFixture('kategori-list'))
  })

  it('exposes listKategoriSeni with the documented arity (1 + optional database)', () => {
    // The verifier inspects `fn.length` to pass the active tournament id.
    expect(listKategoriSeni.length).toBe(1)
    expect(listKategori.length).toBe(1)
    expect(getRekapJuara.length).toBe(2)
    expect(tandingPayload.length).toBe(1)
    expect(seniPayload.length).toBe(1)
  })
})

describe('service-parity adapter — rekap juara', () => {
  it('getRekapJuara(3, 5) deep-equals rekap-juara-kelas-3', () => {
    deepStrictEqual(getRekapJuara(3, 5, handle.db), serviceFixture('rekap-juara-kelas-3'))
  })

  it('returns {} for a class with fewer than two bracket rounds (legacy catch)', () => {
    expect(getRekapJuara(9999, 5, handle.db)).toEqual({})
  })
})
