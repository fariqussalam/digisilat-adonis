/** Tournament domain checks against a fresh, fictional database per test. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { openDatabase, type DatabaseHandle } from '../../../src/db/client'
import { runMigrations } from '../../../src/db/migrate'
import {
  activateTournament, createTournament, deleteTournamentAndData, deleteTournamentData,
  findTournamentById, getTournamentList, seedTournament, TournamentHasDataError, updateTournament,
} from '../../../src/domain/tournament'
import { listKategoriSeni, listKelas, listKontingen, listPesilat, listPesilatSeni } from '../../../src/db/repos'

let handle: DatabaseHandle
beforeEach(() => {
  handle = openDatabase(':memory:')
  runMigrations(handle.db)
})
afterEach(() => handle.client.close())

function make(name: string) { return createTournament({ nama: name }, handle.db) }

describe('tournament CRUD and activation', () => {
  it('lists created tournaments in order with empty schedule defaults', () => {
    const a = make('Contoh A')
    const b = make('Contoh B')
    expect(getTournamentList(handle.db).map((row) => row.id)).toEqual([a.id, b.id])
    expect(a).toMatchObject({ nama: 'Contoh A', is_active: 0, jadwal_generated: 0,
      jadwal_seni_generated: 0, jumlah_gelanggang: null, jumlah_pool: null, logo_1: null })
    expect(a.created_at).toMatch(/^\d{4}-\d{2}-\d{2}/)
  })

  it('updates text and logos, keeping omitted values; missing row returns undefined', () => {
    const a = make('Contoh A')
    expect(updateTournament({ id: a.id, nama: 'Diubah', logo_1: '/uploads/example.png' }, handle.db))
      .toMatchObject({ nama: 'Diubah', logo_1: '/uploads/example.png' })
    expect(updateTournament({ id: a.id, tempat: 'Contoh', logo_2: null }, handle.db))
      .toMatchObject({ nama: 'Diubah', tempat: 'Contoh', logo_1: '/uploads/example.png', logo_2: null })
    expect(updateTournament({ id: 999, nama: 'X' }, handle.db)).toBeUndefined()
  })

  it('activates only the selected tournament and ignores a missing ID', () => {
    const a = make('Contoh A'), b = make('Contoh B')
    expect(activateTournament(a.id, handle.db)).toBe(true)
    expect(activateTournament(b.id, handle.db)).toBe(true)
    expect(activateTournament(999, handle.db)).toBe(false)
    expect(getTournamentList(handle.db).filter((row) => row.is_active).map((row) => row.id)).toEqual([b.id])
  })
})

describe('tournament sample data', () => {
  it('creates fictional entries and the correct Seni types in the target tournament', () => {
    const a = make('Contoh A'), b = make('Contoh B')
    expect(seedTournament(a.id, handle.db)).toEqual({ found: true, success: true })
    expect(listKontingen(a.id, handle.db)).toHaveLength(2)
    expect(listKelas(a.id, handle.db)).toHaveLength(1)
    expect(listKategoriSeni(a.id, handle.db).map((row) => row.jenis)).toEqual(['TUNGGAL', 'GANDA', 'REGU'])
    expect(listPesilat({ tournamentId: a.id }, handle.db)).toHaveLength(2)
    expect(listPesilatSeni({ tournamentId: a.id }, handle.db)).toHaveLength(3)
    expect(listKontingen(b.id, handle.db)).toHaveLength(0)
    expect(seedTournament(999, handle.db)).toEqual({ found: false, success: false })
  })

  it('rejects a repeated seed without modifying existing data', () => {
    const a = make('Contoh A')
    seedTournament(a.id, handle.db)
    expect(() => seedTournament(a.id, handle.db)).toThrow(TournamentHasDataError)
    expect(listKontingen(a.id, handle.db)).toHaveLength(2)
    expect(listPesilat({ tournamentId: a.id }, handle.db)).toHaveLength(2)
    expect(listPesilatSeni({ tournamentId: a.id }, handle.db)).toHaveLength(3)
  })

  it('clears only the selected tournament and allows seeding it again', () => {
    const a = make('Contoh A'), b = make('Contoh B')
    seedTournament(a.id, handle.db)
    seedTournament(b.id, handle.db)
    deleteTournamentData(a.id, handle.db)
    expect(findTournamentById(a.id, handle.db)).toBeDefined()
    expect(listKontingen(a.id, handle.db)).toHaveLength(0)
    expect(listPesilatSeni({ tournamentId: a.id }, handle.db)).toHaveLength(0)
    expect(listKontingen(b.id, handle.db)).toHaveLength(2)
    expect(seedTournament(a.id, handle.db)).toEqual({ found: true, success: true })
    expect(() => deleteTournamentData(999, handle.db)).not.toThrow()
  })

  it('deletes a tournament with its children while preserving another', () => {
    const a = make('Contoh A'), b = make('Contoh B')
    seedTournament(a.id, handle.db)
    seedTournament(b.id, handle.db)
    expect(deleteTournamentAndData(a.id, handle.db)).toBe(true)
    expect(findTournamentById(a.id, handle.db)).toBeUndefined()
    expect(listKontingen(a.id, handle.db)).toHaveLength(0)
    expect(listKontingen(b.id, handle.db)).toHaveLength(2)
    expect(deleteTournamentAndData(999, handle.db)).toBe(false)
  })
})
