/** Schedule and output checks using a six-entrant synthetic bracket. */
import { describe, expect, it } from 'bun:test'
import JSZip from 'jszip'
import { findPertandingan, findTournament, updatePertandingan } from '../../../src/db/repos'
import { inputSkor } from '../../../src/domain/tanding-live'
import {
  buildCetakJadwalGelanggang, buildCetakSemuaJadwal, getBracketInfo,
  getJadwalTandingPage, getNilai, getPertandinganAktif, getPertandinganList,
  getPertandinganStatus, resetGelanggang, ScheduleError, updateGelanggang, updatePartai,
} from '../../../src/domain/jadwal-tanding'
import { createSyntheticBracket, pertandinganRows } from './helpers'

async function documentText(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(new Uint8Array(buffer))
  return (await zip.file('word/document.xml')!.async('string')).replace(/<[^>]+>/g, '')
}

describe('synthetic Tanding schedule', () => {
  it('shows the correct BYEs, filters, status and arena without writing on read', () => {
    const { db, kelasId, quarter } = createSyntheticBracket()
    const database = db.handle.db
    updatePertandingan(quarter[1]!.id, { status: 'BERJALAN', nomor_gelanggang: 1, nomor_partai: '2' }, database)
    const before = pertandinganRows(db, db.tournamentId)
    const list = getPertandinganList({ kelas: kelasId }, db.tournamentId, true, database)
    expect(list.some((row) => row.id === quarter[0]!.id && row.pemenang === 'MERAH')).toBe(true)
    expect(list.some((row) => row.id === quarter[3]!.id && row.pemenang === 'MERAH')).toBe(true)
    expect(getPertandinganAktif(1, db.tournamentId, database)?.id).toBe(quarter[1]!.id)
    expect(getPertandinganAktif(2, db.tournamentId, database)).toBeNull()
    const page = getJadwalTandingPage({ id: db.tournamentId, jumlah_gelanggang: 2 }, { kelas: String(kelasId) }, database)
    expect(page.gelanggangMap['1']!.map((row) => row.id)).toContain(quarter[1]!.id)
    expect(pertandinganRows(db, db.tournamentId)).toEqual(before)
    expect(getPertandinganStatus('BERJALAN').value).toBe('Sedang Berjalan')
    expect(getPertandinganStatus(null).value).toBe('Belum Dimulai')
    db.close()
  })

  it('updates assignments and resets only its tournament', () => {
    const { db, quarter } = createSyntheticBracket()
    const database = db.handle.db
    expect(updateGelanggang(db.tournamentId, '2', database)).toBe(true)
    expect(updateGelanggang(db.tournamentId, 'invalid', database)).toBe(false)
    expect(updatePartai({ id: quarter[1]!.id, nomor_gelanggang: '2', nomor_partai: '10' }, database)?.nomor_partai).toBe('10')
    expect(updatePartai({ id: 99999, nomor_gelanggang: '1', nomor_partai: '1' }, database)).toBeNull()
    resetGelanggang(db.tournamentId, database)
    expect(findTournament(db.tournamentId, database)?.jumlah_gelanggang).toBe(0)
    expect(findPertandingan(quarter[1]!.id, database)?.nomor_gelanggang).toBeNull()
    expect(findPertandingan(quarter[1]!.id, database)?.nomor_partai).toBe('10')
    db.close()
  })

  it('renders bracket data and reports tied judges', () => {
    const { db, kelasId, quarter } = createSyntheticBracket()
    const database = db.handle.db
    const bracket = getBracketInfo(kelasId, database)
    expect(bracket.bagan?.jumlahPeserta).toBe(6)
    expect(bracket.teams).toHaveLength(4)
    expect(() => getBracketInfo(99999, database)).toThrow(ScheduleError)
    inputSkor(quarter[1]!.id, 1, { sudut: 'merah', ronde: 1, indikator: '+', nilai: 2, nilaiString: '2' }, database)
    expect(getNilai(quarter[1]!.id, database).juri_seri.map((row) => row.nomor_juri)).toEqual([2, 3, 4, 5])
    db.close()
  })

  it('renders actual DOCX files for all arenas and one arena', async () => {
    const { db, quarter } = createSyntheticBracket()
    const database = db.handle.db
    updatePartai({ id: quarter[1]!.id, nomor_gelanggang: '1', nomor_partai: '2' }, database)
    const all = await buildCetakSemuaJadwal({}, db.tournamentId, { database, nowMs: 1 })
    expect(all.filename).toBe('jadwal-tanding-1.docx')
    const text = await documentText(all.buffer)
    expect(text).toContain('Kelas Contoh Pesilat 2')
    expect(text).toContain('Kelas Contoh Pesilat 3')
    expect(text).not.toContain('Kelas Contoh Pesilat 4')
    const one = await buildCetakJadwalGelanggang({ nomor_gelanggang: '1' }, db.tournamentId, { database, nowMs: 1 })
    expect(await documentText(one.buffer)).toContain('Kelas Contoh Pesilat 2')
    db.close()
  })
})
