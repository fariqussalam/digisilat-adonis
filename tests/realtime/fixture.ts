/** Add independent fictional Tanding matches for realtime protocol tests. */
import type { DatabaseHandle } from '../../src/db/client'

export function addRealtimeMatches(handle: DatabaseHandle): void {
  for (let id = 14; id <= 21; id++) {
    handle.client.run(`INSERT INTO pertandingan
      (id, tournament_id, kelas_id, ronde, jenis, nomor_gelanggang, nomor_partai, peserta_merah_id, peserta_biru_id, status)
      VALUES (?, 5, 5, 1, 'KUALIFIKASI', 1, ?, 10, 11, ?)`,
      [id, String(id), id === 20 ? 'SELESAI' : 'BELUM_DIMULAI'])
    handle.client.run('INSERT INTO kualifikasi (pertandingan_id, merah_id, biru_id) VALUES (?, 10, 11)', [id])
  }
}
