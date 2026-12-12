import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { openDatabase, type DatabaseHandle } from '../../src/db/client'
import { runMigrations } from '../../src/db/migrate'
import { clearTournamentData, seedTournamentRecord } from '../../src/modules/tournaments/service'

let handle: DatabaseHandle

beforeEach(() => {
  handle = openDatabase(':memory:')
  runMigrations(handle.db)
  handle.client.exec("INSERT INTO tournament (id, nama, is_active) VALUES (1, 'Contoh A', 1), (2, 'Contoh B', 0)")
})
afterEach(() => handle.client.close())

function count(table: string, id: number): number {
  return handle.client.query<{ n: number }, [number]>(`SELECT count(*) AS n FROM ${table} WHERE tournament_id = ?`).get(id)!.n
}

describe('tournament sample and clearing', () => {
  it('seeds explicitly fictional units and valid Seni categories in only the selected tournament', () => {
    expect(seedTournamentRecord(handle.db, 1)).toEqual({ found: true, success: true })
    expect(count('kontingen', 1)).toBe(2)
    expect(count('pesilat', 1)).toBe(2)
    expect(count('pesilat_seni', 1)).toBe(3)
    expect(count('pesilat_seni', 2)).toBe(0)
    expect(handle.client.query('SELECT jenis FROM kategori_seni WHERE tournament_id = 1 ORDER BY id').all())
      .toEqual([{ jenis: 'TUNGGAL' }, { jenis: 'GANDA' }, { jenis: 'REGU' }])
    expect(handle.client.query<{ n: number }, []>(`SELECT count(*) AS n FROM pesilat_seni p
      JOIN kategori_seni k ON k.id = p.kategori_seni_id AND k.tournament_id = p.tournament_id
      JOIN kontingen c ON c.id = p.kontingen_id AND c.tournament_id = p.tournament_id`).get()!.n).toBe(3)
    expect(seedTournamentRecord(handle.db, 999)).toEqual({ found: false, success: false })
  })

  it('returns a clear conflict and preserves rows on a repeated request', () => {
    seedTournamentRecord(handle.db, 1)
    expect(() => seedTournamentRecord(handle.db, 1)).toThrow(
      'Turnamen sudah memiliki data. Gunakan turnamen kosong untuk memuat data contoh.',
    )
    try {
      seedTournamentRecord(handle.db, 1)
      throw new Error('expected conflict')
    } catch (error) {
      expect(error).toMatchObject({ code: 'CONFLICT', status: 409 })
    }
    expect(count('kontingen', 1)).toBe(2)
    expect(count('pesilat_seni', 1)).toBe(3)
  })

  it('rejects even unrelated existing tournament data without inserting samples', () => {
    handle.client.exec("INSERT INTO jabatan (tournament_id, nama) VALUES (1, 'Jabatan Contoh')")
    expect(() => seedTournamentRecord(handle.db, 1)).toThrow('Turnamen sudah memiliki data')
    expect(count('jabatan', 1)).toBe(1)
    expect(count('kontingen', 1)).toBe(0)
  })

  it('rolls back every sample insert when a participant insert fails', () => {
    handle.client.exec("CREATE TRIGGER fail_sample BEFORE INSERT ON pesilat_seni BEGIN SELECT RAISE(ABORT, 'test failure'); END")
    expect(() => seedTournamentRecord(handle.db, 1)).toThrow()
    for (const table of ['kontingen', 'kelas', 'kategori_seni', 'pesilat', 'pesilat_seni']) {
      expect(count(table, 1)).toBe(0)
    }
  })

  it('clears only the selected tournament and resets its schedule state', () => {
    seedTournamentRecord(handle.db, 1)
    seedTournamentRecord(handle.db, 2)
    handle.client.exec('UPDATE tournament SET jadwal_generated = 1, jadwal_seni_generated = 1, jumlah_gelanggang = 2, jumlah_pool = 3')
    clearTournamentData(handle.db, 1)
    for (const table of ['kontingen', 'kelas', 'kategori_seni', 'pesilat', 'pesilat_seni']) {
      expect(count(table, 1)).toBe(0)
      expect(count(table, 2)).toBeGreaterThan(0)
    }
    expect(handle.client.query('SELECT nama, is_active, jadwal_generated, jadwal_seni_generated, jumlah_gelanggang, jumlah_pool FROM tournament WHERE id = 1').get())
      .toEqual({ nama: 'Contoh A', is_active: 1, jadwal_generated: 0, jadwal_seni_generated: 0, jumlah_gelanggang: null, jumlah_pool: null })
    expect(handle.client.query('SELECT jadwal_generated, jadwal_seni_generated, jumlah_gelanggang, jumlah_pool FROM tournament WHERE id = 2').get())
      .toEqual({ jadwal_generated: 1, jadwal_seni_generated: 1, jumlah_gelanggang: 2, jumlah_pool: 3 })
  })

  it('rolls back clear when a child deletion fails', () => {
    seedTournamentRecord(handle.db, 1)
    handle.client.exec("UPDATE tournament SET jadwal_generated = 1 WHERE id = 1; CREATE TRIGGER fail_clear BEFORE DELETE ON kontingen BEGIN SELECT RAISE(ABORT, 'test failure'); END")
    expect(() => clearTournamentData(handle.db, 1)).toThrow()
    expect(count('pesilat', 1)).toBe(2)
    expect(count('pesilat_seni', 1)).toBe(3)
    expect(count('kontingen', 1)).toBe(2)
    expect(handle.client.query<{ jadwal_generated: number }, []>('SELECT jadwal_generated FROM tournament WHERE id = 1').get()!.jadwal_generated).toBe(1)
  })
})
