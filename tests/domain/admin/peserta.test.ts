/**
 * Peserta domain — `PesertaController` / `PesilatService` port checks.
 *
 * Covers the list shapes the frozen views dereference (`kelas.nama`,
 * `kategoriSeni.nama`, `kontingen.nama`, `jabatan.nama`), the single-row CRUD
 * and the bulk group actions including the documented crash-bug fixes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  createPeserta,
  deletePeserta,
  findPeserta,
  getOfficialList,
  getPesilatSeniList,
  getPesilatTandingList,
  savePesertaGroup,
  savePesertaSeniGroup,
  updatePeserta,
} from '../../../src/domain/peserta'
import { listOfficials, listPesilat, listPesilatSeni } from '../../../src/db/repos'
import { createTempApp, type TempApp } from './helpers'

let app: TempApp

beforeEach(() => {
  app = createTempApp()
  app.handle.client.exec("INSERT INTO officials(id,nama,kontingen_id,jabatan_id,tournament_id) VALUES(3,'Official Contoh',2,2,5)")
})

afterEach(() => {
  app.close()
})

function db() {
  return app.handle.db
}

describe('PesertaController list pages', () => {
  it('tanding rows carry `kelas` and `kontingen` objects (views read .nama)', () => {
    const list = getPesilatTandingList(5, db())
    expect(list).toHaveLength(10)
    expect(list[0]!.nama).toBe('Atlet 2')
    expect(list[0]!.kelas!.nama).toBe('kelas 3')
    expect(list[0]!.kontingen!.nama).toBe('kontingen 2')
    // id order matches the legacy `where({tournament_id}).fetch()`.
    expect(list.map((row) => row.id)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('seni rows attach the relation as `kategoriSeni` (camelCase, legacy quirk)', () => {
    const list = getPesilatSeniList(5, db())
    expect(list).toHaveLength(3)
    expect(list[0]!.nama).toBe('Seni 4')
    expect(list[0]!.kategoriSeni!.nama).toBe('TUNGGAL 4')
    expect(list[0]!.kontingen!.nama).toBe('kontingen 4')
    expect(Object.keys(list[0]!)).toContain('kategoriSeni')
  })

  it('official rows carry `jabatan` and `kontingen` objects', () => {
    const list = getOfficialList(5, db())
    expect(list).toHaveLength(1)
    expect(list[0]!.jabatan!.nama).toBe('Manajer')
    expect(list[0]!.kontingen!.nama).toBe('kontingen 2')
  })
})

describe('PesertaController save (type from the BODY)', () => {
  it('creates a tanding pesilat from nama/kelas/kontingen', () => {
    const created = createPeserta(
      'tanding',
      { nama: 'Pesilat Baru', kelas: '3', kontingen: '7' },
      5,
      db(),
    )
    const row = listPesilat({ tournamentId: 5 }, db()).find((entry) => entry.id === created.id)!
    expect(row.nama).toBe('Pesilat Baru')
    expect(row.kelas_id).toBe(3)
    expect(row.kontingen_id).toBe(7)
    expect(row.tournament_id).toBe(5)
  })

  it('creates a seni pesilat from nama/kategoriSeni/kontingen', () => {
    const created = createPeserta(
      'seni',
      { nama: 'Pesilat Seni', kategoriSeni: '4', kontingen: '7' },
      5,
      db(),
    )
    const row = listPesilatSeni({ tournamentId: 5 }, db()).find((entry) => entry.id === created.id)!
    expect(row.kategori_seni_id).toBe(4)
    expect(row.kontingen_id).toBe(7)
    expect(row.nama).toBe('Pesilat Seni')
  })

  it('creates an official from nama/jabatan/kontingen (also the unknown-type fallback)', () => {
    const created = createPeserta(
      'official',
      { nama: 'Official Baru', jabatan: '2', kontingen: '7' },
      5,
      db(),
    )
    const row = listOfficials(5, db()).find((entry) => entry.id === created.id)!
    expect(row.jabatan_id).toBe(2)
    expect(row.kontingen_id).toBe(7)
  })
})

describe('PesertaController update / delete (type from the BODY)', () => {
  it('updates a tanding row and redirects to /peserta/tanding', () => {
    const updated = updatePeserta(
      'tanding',
      5,
      { nama: 'Okky Ubah', kelas: '5', kontingen: '8' },
      5,
      db(),
    )!
    expect(updated.nama).toBe('Okky Ubah')
    expect(findPeserta('tanding', 5, db())!.nama).toBe('Okky Ubah')
  })

  it('updates seni and official rows', () => {
    expect(
      updatePeserta('seni', 4, { nama: 'Hafizh Ubah', kategoriSeni: '5', kontingen: '8' }, 5, db())!.nama,
    ).toBe('Hafizh Ubah')
    expect(
      updatePeserta('official', 3, { nama: 'Rizki Ubah', jabatan: '2', kontingen: '8' }, 5, db())!.nama,
    ).toBe('Rizki Ubah')
  })

  it('deletes undrawn rows, refuses drawn ones and reports false for missing rows', () => {
    // 5 and 2 are in the seeded draw; deleting them would corrupt the bracket.
    expect(() => deletePeserta('tanding', 5, db())).toThrow()
    expect(findPeserta('tanding', 5, db())).toBeDefined()
    expect(() => deletePeserta('seni', 4, db())).toThrow()

    const created = createPeserta(
      'tanding',
      { nama: 'Hapus Saya', kelas: '5', kontingen: '7' },
      5,
      db(),
    )
    expect(deletePeserta('tanding', created.id, db())).toBe(true)
    expect(findPeserta('tanding', created.id, db())).toBeUndefined()
    expect(deletePeserta('official', 3, db())).toBe(true)
    expect(deletePeserta('tanding', 9999, db())).toBe(false)
  })
})

describe('PesertaController.saveGroup (path :type, repeated nama[]/kelas[])', () => {
  it('inserts one row per (nama, kelas) pair, awaited before returning', () => {
    const result = savePesertaGroup(
      { kontingen: '7', nama: ['Bulk Satu', 'Bulk Dua'], kelas: ['3', '5'] },
      5,
      db(),
    )
    expect(result).toEqual({ kontingenFound: true, inserted: 2 })

    // The rows are already committed: a fresh query sees them immediately.
    const rows = listPesilat({ tournamentId: 5 }, db()).filter((row) => row.nama.startsWith('Bulk'))
    expect(rows.map((row) => [row.nama, row.kelas_id, row.kontingen_id])).toEqual([
      ['Bulk Satu', 3, 7],
      ['Bulk Dua', 5, 7],
    ])
  })

  it('treats a single nama string as ONE row (legacy iterated its characters)', () => {
    const result = savePesertaGroup({ kontingen: '7', nama: 'Tunggal Nama', kelas: '3' }, 5, db())
    expect(result.inserted).toBe(1)
    expect(listPesilat({ tournamentId: 5 }, db()).filter((row) => row.nama === 'Tunggal Nama')).toHaveLength(1)
  })

  it('skips rows whose kelas select is empty / unselected', () => {
    const result = savePesertaGroup(
      { kontingen: '7', nama: ['Tanpa Kelas', 'Dengan Kelas'], kelas: ['', '3'] },
      5,
      db(),
    )
    expect(result.inserted).toBe(1)
    expect(listPesilat({ tournamentId: 5 }, db()).some((row) => row.nama === 'Tanpa Kelas')).toBe(false)
  })

  it('reports kontingenFound:false so the handler can return the redirect (no crash)', () => {
    const result = savePesertaGroup({ kontingen: '999', nama: 'X', kelas: '3' }, 5, db())
    expect(result).toEqual({ kontingenFound: false, inserted: 0 })
    expect(listPesilat({ tournamentId: 5 }, db())).toHaveLength(10)
  })
})

describe('PesertaController.saveSeniGroup', () => {
  it('inserts one row per (nama, kategori) pair', () => {
    const result = savePesertaSeniGroup(
      { kontingen: '7', nama: ['Seni Satu', 'Seni Dua'], kategori: ['4', '5'] },
      5,
      db(),
    )
    expect(result).toEqual({ kontingenFound: true, inserted: 2 })
    const rows = listPesilatSeni({ tournamentId: 5 }, db()).filter((row) => ['Seni Satu', 'Seni Dua'].includes(row.nama!))
    expect(rows.map((row) => [row.nama, row.kategori_seni_id])).toEqual([
      ['Seni Satu', 4],
      ['Seni Dua', 5],
    ])
  })

  it('validates the empty kategori select (documented crash bug)', () => {
    const result = savePesertaSeniGroup(
      { kontingen: '7', nama: ['Tanpa Kategori', 'Dengan Kategori'], kategori: ['', '4'] },
      5,
      db(),
    )
    expect(result.inserted).toBe(1)
    expect(listPesilatSeni({ tournamentId: 5 }, db()).some((row) => row.nama === 'Tanpa Kategori')).toBe(false)
  })

  it('treats a single nama/kategori string as one row', () => {
    const result = savePesertaSeniGroup({ kontingen: '7', nama: 'Seni Tunggal', kategori: '4' }, 5, db())
    expect(result.inserted).toBe(1)
  })

  it('reports kontingenFound:false for a missing kontingen', () => {
    expect(savePesertaSeniGroup({ kontingen: '999', nama: 'X', kategori: '4' }, 5, db())).toEqual({
      kontingenFound: false,
      inserted: 0,
    })
  })
})
