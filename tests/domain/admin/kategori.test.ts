/**
 * Kategori domain — `KategoriController` / `KategoriService` port checks.
 *
 * The `typeList` local is pinned to `legacy/fixtures/services/kategori-list.json`
 * (the same golden shape the verify harness deep-equals).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  KategoriInUseError,
  createKategori,
  createKategoriSeniRecord,
  deleteKategori,
  deleteKategoriSeniRecord,
  findKategoriSeniById,
  getKategoriList,
  getKategoriListByType,
  getKategoriSeniList,
  getKelasList,
  getKontingenList,
  jenisFromName,
  manualUpdateKategoriSeni,
  updateKategori,
  updateKategoriSeniRecord,
} from '../../../src/domain/kategori'
import { kategoriSeni, listJabatan } from '../../../src/db/repos'
import { createTempApp, type TempApp } from './helpers'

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

describe('KategoriController.index', () => {
  it('lists both tournament master groups', () => {
    expect(getKategoriList(5, db())).toHaveLength(2)
  })

  it('lists the six tournament-5 seni categories for the separate card', () => {
    const list = getKategoriSeniList(5, db())
    expect(list.map((row) => row.id)).toEqual([4, 5, 6, 7, 8, 9])
    expect(list.map((row) => row.jenis)).toEqual(['TUNGGAL', 'GANDA', 'REGU', 'TUNGGAL', 'GANDA', 'REGU'])
  })

  it('getKategoriListByType resolves each of the four factories', () => {
    expect(getKategoriListByType('KONTINGEN', 5, db())).toHaveLength(34)
    expect(getKategoriListByType('KELAS', 5, db())).toHaveLength(22)
    expect(getKategoriListByType('SENI', 5, db())).toHaveLength(6)
    expect(getKategoriListByType('JABATAN', 5, db())).toHaveLength(2)
    expect(() => getKategoriListByType('NOPE', 5, db())).toThrow()
  })

  it('getKelasList / getKontingenList return the raw rows', () => {
    expect(getKelasList(5, db()).map((row) => row.nama)).toContain('kelas 3')
    expect(getKontingenList(5, db()).map((row) => row.nama)).toContain('kontingen 2')
  })
})

describe('KategoriController save/update/delete (all four types)', () => {
  it('creates, renames and deletes a Kontingen', () => {
    const created = createKategori({ nama: 'Test Kontingen', type: 'KONTINGEN' }, 5, db())
    expect(created.tournament_id).toBe(5)
    expect(created.nama).toBe('Test Kontingen')

    const renamed = updateKategori({ id: created.id, nama: 'Test Ubah', type: 'KONTINGEN' }, db())!
    expect(renamed.nama).toBe('Test Ubah')

    expect(deleteKategori({ id: created.id, type: 'KONTINGEN' }, db())).toBe(true)
    expect(getKontingenList(5, db()).some((row) => row.id === created.id)).toBe(false)
  })

  it('creates/updates/deletes a Kelas', () => {
    const created = createKategori({ nama: 'Kelas Test', type: 'KELAS' }, 5, db())
    expect(getKelasList(5, db()).some((row) => row.id === created.id)).toBe(true)
    expect(updateKategori({ id: created.id, nama: 'Kelas Ubah', type: 'KELAS' }, db())!.nama).toBe('Kelas Ubah')
    expect(deleteKategori({ id: created.id, type: 'KELAS' }, db())).toBe(true)
  })

  it('creates/updates/deletes a Jabatan', () => {
    const created = createKategori({ nama: 'Jabatan Test', type: 'JABATAN' }, 5, db())
    expect(listJabatan(5, db()).some((row) => row.nama === 'Jabatan Test')).toBe(true)
    expect(updateKategori({ id: created.id, nama: 'Jabatan Ubah', type: 'JABATAN' }, db())!.nama).toBe('Jabatan Ubah')
    expect(deleteKategori({ id: created.id, type: 'JABATAN' }, db())).toBe(true)
  })

  it('refuses to delete a category that participants still reference', () => {
    expect(() => deleteKategori({ id: 3, type: 'KELAS' }, db())).toThrow(KategoriInUseError)
    expect(getKelasList(5, db()).some((row) => row.id === 3)).toBe(true)
  })

  it('returns undefined / false for findOrFail misses (handlers answer 404)', () => {
    expect(updateKategori({ id: 9999, nama: 'x', type: 'KONTINGEN' }, db())).toBeUndefined()
    expect(deleteKategori({ id: 9999, type: 'KELAS' }, db())).toBe(false)
  })
})

describe('KategoriController seni actions', () => {
  it('saveSeni / editSeni / updateSeni / deleteSeni round-trip', () => {
    const created = createKategoriSeniRecord({ nama: 'Seni Test', jenis: 'GANDA' }, 5, db())
    expect(created.tournament_id).toBe(5)
    expect(created.jenis).toBe('GANDA')
    expect(findKategoriSeniById(created.id, db())!.nama).toBe('Seni Test')

    const updated = updateKategoriSeniRecord({ id: created.id, nama: 'Seni Ubah', jenis: 'REGU' }, db())
    expect(updated.nama).toBe('Seni Ubah')
    expect(updated.jenis).toBe('REGU')

    expect(deleteKategoriSeniRecord(created.id, db()).id).toBe(created.id)
    expect(findKategoriSeniById(created.id, db())).toBeUndefined()
  })

  it('keeps the legacy 500 behaviour for find() misses (throws)', () => {
    expect(() => updateKategoriSeniRecord({ id: 9999, nama: 'x', jenis: 'REGU' }, db())).toThrow()
    expect(() => deleteKategoriSeniRecord(9999, db())).toThrow()
  })

  it('editSeni miss is undefined (findOrFail ⇒ 404)', () => {
    expect(findKategoriSeniById(9999, db())).toBeUndefined()
  })
})

describe('KategoriController.manualUpdateKategori', () => {
  it('derives jenis from names across every tournament and counts the rows', () => {
    const created = createKategoriSeniRecord({ nama: 'Tunggal Manual', jenis: 'GANDA' }, 10, db())
    const expected = db()
      .select()
      .from(kategoriSeni)
      .all()
      .filter((row) => jenisFromName(row.nama) !== undefined).length

    const count = manualUpdateKategoriSeni(db())
    expect(count).toBe(expected)
    expect(findKategoriSeniById(created.id, db())!.jenis).toBe('TUNGGAL')
  })

  it('never changes rows whose name has no Tunggal/Ganda/Regu marker', () => {
    const created = createKategoriSeniRecord({ nama: 'Tanpa Penanda', jenis: 'REGU' }, 5, db())
    manualUpdateKategoriSeni(db())
    expect(findKategoriSeniById(created.id, db())!.jenis).toBe('REGU')
  })
})
