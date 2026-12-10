/**
 * Tournament domain — 1:1 port checks for `TournamentController` /
 * `TournamentService` (CRUD, single-active invariant, logo semantics,
 * seed/:id, delete-data).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  activateTournament,
  createTournament,
  deleteTournamentAndData,
  deleteTournamentData,
  findTournamentById,
  getTournamentList,
  seedTournament,
  updateTournament,
} from '../../../src/domain/tournament'
import {
  findKontingenByNama,
  findKategoriSeni,
  listKategoriSeni,
  listKontingen,
  listKelas,
  listOfficials,
  listPesilat,
  listPesilatSeni,
  listTournaments,
} from '../../../src/db/repos'
import { createTempApp, type TempApp } from './helpers'

const TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

let app: TempApp

beforeEach(() => {
  app = createTempApp()
})

afterEach(() => {
  app.close()
})

function db() {
  return app.handle.db
}

describe('TournamentController.index', () => {
  it('lists seed tournaments oldest id first (5, 6, 10) with the active flags', () => {
    const list = getTournamentList(db())
    expect(list.map((row) => row.id)).toEqual([5, 6, 10])
    expect(list.map((row) => row.is_active)).toEqual([1, 0, 0])
    expect(list[0]!.nama).toBe('Pra Porda 2021')
  })
})

describe('TournamentController.save', () => {
  it('inserts nama/tempat/waktu with legacy defaults (inactive, no schedule)', () => {
    const created = createTournament({ nama: 'Baru', tempat: 'Bandung', waktu: '2026' }, db())

    expect(created.id).toBeGreaterThan(10)
    expect(created.nama).toBe('Baru')
    expect(created.tempat).toBe('Bandung')
    expect(created.waktu).toBe('2026')
    expect(created.is_active).toBe(0)
    expect(created.jadwal_generated).toBe(0)
    expect(created.jadwal_seni_generated).toBe(0)
    expect(created.jumlah_gelanggang).toBeNull()
    expect(created.jumlah_pool).toBeNull()
    expect(created.logo_1).toBeNull()
    expect(created.created_at).toMatch(TIMESTAMP)
    expect(created.updated_at).toMatch(TIMESTAMP)
    expect(getTournamentList(db()).length).toBe(4)
  })
})

describe('TournamentController.update', () => {
  it('keeps logos when the fields are not posted (Lucid skipped undefined)', () => {
    const updated = updateTournament(
      { id: 10, nama: 'Turnamen Pra Proda 2021', tempat: 'Makassar', waktu: '27 - 30 Maret 2020' },
      db(),
    )!

    expect(updated.logo_1).toBe('/uploads/p8TukSJY3cAN-original.jpeg')
    expect(updated.logo_2).toBeNull()
  })

  it('clears a logo when the uploaded URL is null, replaces it with a string', () => {
    const cleared = updateTournament(
      { id: 5, nama: 'Pra Porda 2021', tempat: 'Jakarta ', waktu: '21 - 28 Januari 2021', logo_1: null },
      db(),
    )!
    expect(cleared.logo_1).toBeNull()
    expect(cleared.logo_2).toBe('/uploads/logo_2_Pra_Porda_2021.jpeg')

    const replaced = updateTournament({ id: 5, logo_1: '/uploads/new.png' }, db())!
    expect(replaced.logo_1).toBe('/uploads/new.png')
  })

  it('returns undefined for a missing tournament (handler answers 404)', () => {
    expect(updateTournament({ id: 999, nama: 'x' }, db())).toBeUndefined()
  })
})

describe('TournamentController.activate', () => {
  it('keeps exactly one active row (single-active invariant)', () => {
    expect(activateTournament(10, db())).toBe(true)
    const active = listTournaments(db()).filter((row) => row.is_active === 1)
    expect(active.map((row) => row.id)).toEqual([10])

    expect(activateTournament(5, db())).toBe(true)
    expect(listTournaments(db()).filter((row) => row.is_active === 1).map((row) => row.id)).toEqual([5])
  })

  it('is a no-op 404 path for an unknown id', () => {
    expect(activateTournament(999, db())).toBe(false)
  })
})

describe('TournamentController.seed', () => {
  it('inserts the DTO seed data with legacy NULL master timestamps, awaited', () => {
    const result = seedTournament(6, db())
    expect(result).toEqual({ found: true, success: true })

    expect(listKontingen(6, db())).toHaveLength(34)
    expect(listKelas(6, db())).toHaveLength(22)
    expect(listKategoriSeni(6, db())).toHaveLength(6)
    expect(listPesilat({ tournamentId: 6 }, db())).toHaveLength(13)
    expect(listPesilatSeni({ tournamentId: 6 }, db())).toHaveLength(18)

    // createMany() wrote no timestamps; the per-row peserta save() did.
    const aceh = findKontingenByNama(6, 'Aceh', db())!
    expect(aceh.created_at).toBeNull()
    expect(listPesilat({ tournamentId: 6 }, db())[0]!.created_at).toMatch(TIMESTAMP)

    // jenis is derived from the (lower-case) name.
    const seni = listKategoriSeni(6, db())
    expect(seni.find((row) => row.nama === 'Tunggal Putra')!.jenis).toBe('TUNGGAL')
    expect(seni.find((row) => row.nama === 'Ganda Putra')!.jenis).toBe('GANDA')
    expect(seni.find((row) => row.nama === 'Regu Putra')!.jenis).toBe('REGU')

    // Seed data targets the active tournament's own masters, not t5's.
    expect(listKontingen(5, db())).toHaveLength(34)
  })

  it('does not duplicate rows on a second run (unique indexes) and still answers success', () => {
    expect(seedTournament(6, db()).success).toBe(true)
    const before = listKontingen(6, db()).length
    expect(seedTournament(6, db())).toEqual({ found: true, success: true })
    expect(listKontingen(6, db()).length).toBe(before)
    expect(listPesilat({ tournamentId: 6 }, db()).length).toBe(13)
  })

  it('redirects (found: false) for a missing tournament', () => {
    expect(seedTournament(999, db())).toEqual({ found: false, success: false })
  })
})

describe('TournamentController.delete-data', () => {
  it('removes child rows only, leaving the tournament and other tournaments intact', () => {
    deleteTournamentData(6, db())
    seedTournament(6, db())
    deleteTournamentData(6, db())

    expect(findTournamentById(6, db())).toBeDefined()
    expect(listKontingen(6, db())).toHaveLength(0)
    expect(listKelas(6, db())).toHaveLength(0)
    expect(listKategoriSeni(6, db())).toHaveLength(0)
    expect(listPesilat({ tournamentId: 6 }, db())).toHaveLength(0)
    expect(listPesilatSeni({ tournamentId: 6 }, db())).toHaveLength(0)

    expect(listKontingen(5, db())).toHaveLength(34)
    expect(listPesilat({ tournamentId: 5 }, db())).toHaveLength(10)
  })

  it('is a silent no-op for an unknown tournament id', () => {
    expect(() => deleteTournamentData(999, db())).not.toThrow()
  })
})

describe('TournamentController.delete', () => {
  it('deletes the tournament and all of its data (cascade)', () => {
    expect(deleteTournamentAndData(6, db())).toBe(true)
    expect(findTournamentById(6, db())).toBeUndefined()
    expect(listKontingen(6, db())).toHaveLength(0)
    expect(findKategoriSeni(1, db())).toBeUndefined()
  })

  it('deletes the seeded active tournament with every dependent row', () => {
    expect(deleteTournamentAndData(5, db())).toBe(true)
    expect(findTournamentById(5, db())).toBeUndefined()
    expect(listKontingen(5, db())).toHaveLength(0)
    expect(listKelas(5, db())).toHaveLength(0)
    expect(listPesilat({ tournamentId: 5 }, db())).toHaveLength(0)
    expect(listPesilatSeni({ tournamentId: 5 }, db())).toHaveLength(0)
    expect(listOfficials(5, db())).toHaveLength(0)
  })

  it('is a silent (swallowed) no-op for an unknown id, like the controller catch', () => {
    expect(deleteTournamentAndData(999, db())).toBe(false)
  })
})
