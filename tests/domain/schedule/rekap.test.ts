import { pengumumanPemenangBaru, mulaiPertandingan } from '../../../src/service/tanding'
import { resetGelanggang } from '../../../src/service/schedule-tanding'
import { findPertandingan } from '../../../src/db/repos'
/** Placements and medals from a synthetic six-athlete bracket. */
import { describe, expect, it } from 'bun:test'
import { createKontingen, createTournament, updatePertandingan, updatePesilat } from '../../../src/db/repos'
import { getKelasList, getRekapJuara, getRekapMedali, RekapMedaliError } from '../../../src/service/recap'
import { createSyntheticBracket } from './helpers'

function finish(fixture: ReturnType<typeof createSyntheticBracket>) {
  const { db, quarter, semi, final } = fixture
  const database = db.handle.db
  // 1 and 2 advance by BYE; 5 and 6 win qualification. 1 and 6 win
  // semifinals; 1 wins final. Hence gold=1, silver=6, bronze=5 and 2.
  for (const match of [quarter[1]!, quarter[3]!]) updatePertandingan(match.id, { pemenang: 'BIRU' }, database)
  updatePertandingan(semi[0]!.id, { pemenang: 'MERAH' }, database)
  updatePertandingan(semi[1]!.id, { pemenang: 'BIRU' }, database)
  updatePertandingan(final.id, { pemenang: 'MERAH' }, database)
}

describe('synthetic Tanding recap', () => {
  it('reports no champion before the final and the worked placements after it', () => {
    const fixture = createSyntheticBracket()
    const { db, kelasId } = fixture
    expect(getKelasList(db.tournamentId, db.handle.db)).toEqual([kelasId])
    expect(getRekapJuara(kelasId, db.tournamentId, db.handle.db).juara1).toBeUndefined()
    finish(fixture)
    const result = getRekapJuara(kelasId, db.tournamentId, db.handle.db)
    expect(result.juara1?.pesilat).toMatchObject({ nama: 'Kelas Contoh Pesilat 1' })
    expect(result.juara2?.pesilat).toMatchObject({ nama: 'Kelas Contoh Pesilat 6' })
    expect(result.juara3.map((row) => 'nama' in row.pesilat ? row.pesilat.nama : '')).toEqual(['Kelas Contoh Pesilat 5', 'Kelas Contoh Pesilat 2'])
    db.close()
  })

  it('counts each medal and keeps the other tournament separate', () => {
    const fixture = createSyntheticBracket()
    const { db, pesilatIds } = fixture
    const kontingen = pesilatIds.map((id, index) => {
      const row = createKontingen({ nama: `Tim ${index + 1}`, tournament_id: db.tournamentId }, db.handle.db)
      updatePesilat(id, { kontingen_id: row.id }, db.handle.db)
      return row
    })
    finish(fixture)
    const result = getRekapMedali(db.tournamentId, db.handle.db)
    expect(result.rekapList[String(kontingen[0]!.id)]!.jumlah).toEqual({ emas: 1, perak: 0, perunggu: 0, total: 1 })
    expect(result.rekapList[String(kontingen[5]!.id)]!.jumlah).toEqual({ emas: 0, perak: 1, perunggu: 0, total: 1 })
    for (const index of [1, 4]) expect(result.rekapList[String(kontingen[index]!.id)]!.jumlah).toEqual({ emas: 0, perak: 0, perunggu: 1, total: 1 })
    const other = createTournament({ nama: 'Turnamen lain' }, db.handle.db)
    expect(getKelasList(other.id, db.handle.db)).toEqual([])
    expect(getRekapMedali(other.id, db.handle.db).kelasList).toEqual([])
    expect(() => getRekapMedali(99999, db.handle.db)).toThrow(RekapMedaliError)
    db.close()
  })
})

it('corrects a winner only before the next start and keeps the result when assignments reset', () => {
  const { db, quarter, semi } = createSyntheticBracket()
  const database = db.handle.db
  const id = quarter[1]!.id
  const next = semi[0]!.id
  const announce = (sudut: string) => pengumumanPemenangBaru({
    pertandingan_id: id, sudut, alasan_kemenangan: 'Menang Teknik',
  }, database)
  try {
    updatePertandingan(id, { nomor_gelanggang: 1, nomor_partai: '7' }, database)
    expect(announce('Merah').ok).toBe(true)
    expect(announce('Biru').ok).toBe(true)
    mulaiPertandingan(next, 1, null, database)
    expect(announce('Merah').ok).toBe(false)
    mulaiPertandingan(next, 1, 'BELUM_DIMULAI', database)
    expect(announce('Merah').ok).toBe(false)
    resetGelanggang(db.tournamentId, database)
    expect(findPertandingan(id, database)).toMatchObject({
      nomor_partai: null, nomor_gelanggang: null, status: 'SELESAI', pemenang: 'BIRU', skor_biru: 1,
    })
  } finally {
    db.close()
  }
})
