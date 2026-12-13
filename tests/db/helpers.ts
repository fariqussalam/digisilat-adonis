import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../src/db/client'
import { runMigrations } from '../../src/db/migrate'
import { seedExample } from '../../src/db/seed'

export type TempImport = ReturnType<typeof importSeedIntoTemp>

export function importSeedIntoTemp() {
  const dir = mkdtempSync(join(tmpdir(), 'digisilat-example-'))
  const dbFile = join(dir, 'test.sqlite')
  const handle = openDatabase(dbFile)
  runMigrations(handle.db)
  seedExample(handle.client)
  return { dir, dbFile, handle, close() { handle.client.close(); rmSync(dir,{recursive:true,force:true}) } }
}

// Two semifinals feed a final. A separate class exercises byes and unplayed slots.
export function addTandingBracket(sql: TempImport['handle']['client']) {
  sql.exec(`
    DELETE FROM pertandingan WHERE id=13;
    INSERT INTO pertandingan(id,tournament_id,kelas_id,ronde,jenis,pemenang,nomor_gelanggang) VALUES
      (12,5,3,1,'KUALIFIKASI','MERAH',1),(13,5,3,1,'KUALIFIKASI','MERAH',1),
      (14,5,3,2,'ELIMINASI','MERAH',1),(15,5,5,1,'KUALIFIKASI','MERAH',1),
      (16,5,5,1,'KUALIFIKASI',NULL,1),(17,5,5,1,'KUALIFIKASI',NULL,1),
      (18,5,5,1,'KUALIFIKASI',NULL,1),(19,5,5,2,'ELIMINASI',NULL,1),
      (20,5,5,2,'ELIMINASI','BIRU',1),(21,5,5,3,'ELIMINASI',NULL,1);
    UPDATE pertandingan SET peserta_merah_id=5, peserta_biru_id=4 WHERE id=12;
    UPDATE pertandingan SET peserta_merah_id=6, peserta_biru_id=7 WHERE id=13;
    UPDATE pertandingan SET peserta_merah_id=11 WHERE id=15;
    UPDATE pertandingan SET peserta_merah_id=8, peserta_biru_id=9 WHERE id=16;
    UPDATE pertandingan SET peserta_merah_id=10 WHERE id=18;
    UPDATE pertandingan SET feeder_a_id=12, feeder_b_id=13 WHERE id=14;
    UPDATE pertandingan SET feeder_a_id=15, feeder_b_id=16 WHERE id=19;
    UPDATE pertandingan SET feeder_a_id=17, feeder_b_id=18 WHERE id=20;
    UPDATE pertandingan SET feeder_a_id=19, feeder_b_id=20 WHERE id=21;
    UPDATE pertandingan SET data_pertandingan='{"id":14}' WHERE id=14;
    UPDATE pertandingan SET status='BERJALAN' WHERE id=18;
    UPDATE pertandingan SET pemenang='MERAH' WHERE id=18;
    UPDATE pertandingan SET data_pertandingan='{"id":13}' WHERE id=13;
    INSERT INTO tanding_penilaian(pertandingan_id,juri_no,sudut,ronde,nilai,posisi) VALUES
      (13,1,'merah',1,1,0),(13,1,'biru',1,2,1),(13,1,'merah',1,1,2),(13,1,'biru',1,1,3);
  `)
}
