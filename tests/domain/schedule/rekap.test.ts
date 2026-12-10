/**
 * Recap behaviour: `rekap-juara` parity against the captured service fixture,
 * view-safe empty recaps, the preserved `rekap-medali` known error, and a
 * corrected medal table once the data is valid.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { openGoldenSeed, createScheduleDb, addKelasWithPesilat } from './helpers'
import type { TempImport } from '../../db/helpers'
import {
  getKelasList,
  getRekapJuara,
  getRekapMedali,
  RekapMedaliError,
} from '../../../src/domain/rekap'
import { serviceFixture } from '../../db/helpers'
import {
  createKualifikasi,
  createPertandingan,
  updatePertandingan,
  updatePesilat,
} from '../../../src/db/repos'

describe('rekap-juara', () => {
  let seed: TempImport
  beforeAll(() => {
    seed = openGoldenSeed()
  })
  afterAll(() => seed.close())

  it('reproduces fixtures/legacy/services/rekap-juara-kelas-3.json', () => {
    const actual = getRekapJuara(3, 5, seed.handle.db)
    expect(actual).toEqual(serviceFixture('rekap-juara-kelas-3'))
  })

  it('kelas 5 has only a bronze (final unplayed) and keeps the legacy bronze defect', () => {
    const rekap = getRekapJuara(5, 5, seed.handle.db)
    expect(rekap.juara1).toBeUndefined()
    expect(rekap.juara2).toBeUndefined()
    expect(rekap.juara3.length).toBe(1)
    expect(rekap.juara3[0]!.pesilat).toMatchObject({ id: 11, nama: 'Deka Junaidi' })
  })

  it('getKelasList = distinct kelas ids in first-match order', () => {
    expect(getKelasList(5, seed.handle.db)).toEqual([3, 5])
    expect(getKelasList(3, seed.handle.db)).toEqual([])
  })

  it('returns a view-safe recap (arrays, not {}) for a 2-participant class', () => {
    const db = createScheduleDb()
    const { kelasId, pesilatIds } = addKelasWithPesilat(db, 2, 'Final Dua')
    const match = createPertandingan(
      { tournament_id: db.tournamentId, kelas_id: kelasId, jenis: 'KUALIFIKASI', ronde: 1 },
      db.handle.db,
    )
    createKualifikasi(
      { pertandingan_id: match.id, merah_id: pesilatIds[0]!, biru_id: pesilatIds[1]! },
      db.handle.db,
    )
    updatePertandingan(match.id, { pemenang: 'MERAH' }, db.handle.db)

    const rekap = getRekapJuara(kelasId, db.tournamentId, db.handle.db)
    // Legacy threw on `ronsemi.ronde` and returned {}, then the view crashed
    // indexing `juara3[0]`; the rewrite returns the arrays the view reads.
    expect(rekap.juaraList).toEqual([])
    expect(rekap.juara1).toBeUndefined()
    expect(rekap.juara2).toBeUndefined()
    expect(rekap.juara3).toEqual([])
    expect(rekap.kelas.id).toBe(kelasId)
    db.close()
  })
})

describe('rekap-medali', () => {
  it('keeps the legacy known error on the seeded cross-tournament kontingen', () => {
    const seed = openGoldenSeed()
    expect(() => getRekapMedali(5, seed.handle.db)).toThrow(RekapMedaliError)
    try {
      getRekapMedali(5, seed.handle.db)
      throw new Error('expected getRekapMedali to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(RekapMedaliError)
      expect((error as RekapMedaliError).code).toBe('KONTINGEN_NOT_FOUND')
      expect((error as Error).message).toContain('medali')
      expect((error as Error).message).toContain('kontingen 5')
    }
    expect(() => getRekapMedali(9999, seed.handle.db)).toThrow(RekapMedaliError)
    seed.close()
  })

  it('computes the correct medal table once the kontingen belongs to the tournament', () => {
    const seed = openGoldenSeed()
    // The seeded gold medalist (pesilat#5) points at kontingen#5, which belongs
    // to the deleted tournament 3. Repair the data by pointing the athlete at
    // the tournament-5 "Sulawesi Selatan" row (id 34), the realistic fixup.
    updatePesilat(5, { kontingen_id: 34 }, seed.handle.db)

    const rekap = getRekapMedali(5, seed.handle.db)
    expect(rekap.tournament!.id).toBe(5)
    expect(rekap.kelasList).toEqual([
      { kelas_id: 3, nama: 'A Putra 1' },
      { kelas_id: 5, nama: 'B Putra' },
    ])
    // Kontingen rows are alphabetical (legacy ORDER BY nama ASC).
    const names = rekap.kontingenList.map((kontingen) => kontingen.nama)
    expect(names).toEqual([...names].sort((a, b) => (a === b ? 0 : a > b ? 1 : -1)))
    expect(Object.keys(rekap.rekapList).length).toBe(rekap.kontingenList.length)

    // 1 gold (kelas 3, kontingen 34), 1 silver (kelas 3, kontingen 12),
    // 1 bronze (kelas 5, kontingen 7) — no medal for the unplayed final.
    const goldEntry = rekap.rekapList['34']!
    expect(goldEntry.jumlah).toEqual({ emas: 1, perak: 0, perunggu: 0, total: 1 })
    expect(goldEntry.jumlahPerKelas['3']).toEqual({ emas: 1 })
    expect(goldEntry.medali).toEqual([
      { jenisMedali: 'emas', pesilat: { id: 5, nama: 'Okky Muharia' }, kelas: 3 },
    ])

    const silverEntry = rekap.rekapList['12']!
    expect(silverEntry.jumlah).toEqual({ emas: 0, perak: 1, perunggu: 0, total: 1 })
    expect(silverEntry.medali[0]).toMatchObject({ jenisMedali: 'perak', pesilat: { id: 6 } })

    const bronzeEntry = rekap.rekapList['7']!
    expect(bronzeEntry.jumlah).toEqual({ emas: 0, perak: 0, perunggu: 1, total: 1 })
    expect(bronzeEntry.medali[0]).toMatchObject({ jenisMedali: 'perunggu', kelas: 5 })

    // Every kontingen gets a per-class entry for every class (the frozen view
    // indexes them unconditionally).
    for (const kontingen of rekap.kontingenList) {
      const entry = rekap.rekapList[String(kontingen.id)]!
      expect(Object.keys(entry.jumlahPerKelas).sort()).toEqual(['3', '5'])
    }
    // `total` is the plain medal sum, no weighting (legacy).
    for (const entry of Object.values(rekap.rekapList)) {
      expect(entry.jumlah.total).toBe(entry.jumlah.emas + entry.jumlah.perak + entry.jumlah.perunggu)
    }
    seed.close()
  })
})
