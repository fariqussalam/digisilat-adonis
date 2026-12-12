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
    INSERT INTO kualifikasi(pertandingan_id,merah_id,biru_id) VALUES
      (12,5,4),(13,6,7),(15,11,NULL),(16,8,9),(17,NULL,NULL),(18,10,NULL);
    INSERT INTO eliminasi(pertandingan_id,pemenang_a_id,pemenang_b_id) VALUES (14,12,13),(19,15,16),(20,17,18),(21,19,20);
    UPDATE pertandingan SET data_pertandingan='{"id":14}' WHERE id=14;
    UPDATE pertandingan SET status='BERJALAN' WHERE id=18;
    UPDATE pertandingan SET pemenang='MERAH' WHERE id=18;
    UPDATE pertandingan SET data_pertandingan='{"id":13}' WHERE id=13;
    INSERT INTO tanding_penilaian(pertandingan_id,juri_no,sudut,ronde,nilai,posisi) VALUES
      (13,1,'merah',1,1,0),(13,1,'biru',1,2,1),(13,1,'merah',1,1,2),(13,1,'biru',1,1,3);
  `)
}
