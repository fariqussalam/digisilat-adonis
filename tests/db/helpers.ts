import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../src/db/client'
import { runMigrations } from '../../src/db/migrate'

export type TempImport = ReturnType<typeof importSeedIntoTemp>

export function importSeedIntoTemp() {
  const dir = mkdtempSync(join(tmpdir(), 'digisilat-example-'))
  const dbFile = join(dir, 'test.sqlite')
  const handle = openDatabase(dbFile)
  runMigrations(handle.db)
  const sql = handle.client
  sql.exec(`
    INSERT INTO tournament(id,nama,tempat,waktu,is_active,jumlah_gelanggang,jumlah_pool,jadwal_generated,jadwal_seni_generated)
    VALUES (5,'Piala Contoh','Tangerang','2026',1,2,2,1,1),(6,'Piala Kedua','Jakarta','2026',0,NULL,NULL,0,0),(10,'Piala Ketiga',NULL,NULL,0,NULL,NULL,0,0);
    INSERT INTO jabatan(id,nama,tournament_id) VALUES(1,'Pelatih',5),(2,'Manajer',5);
  `)
  for (const [table, count] of [['kontingen',34],['kelas',22]] as const) {
    for (let i=1;i<=count;i++) sql.run(`INSERT INTO ${table}(id,nama,tournament_id) VALUES(?,?,5)`,[i,`${table} ${i}`])
  }
  for (let i=4;i<=9;i++) {
    const jenis = ['TUNGGAL','GANDA','REGU'][(i-4)%3]!
    sql.run('INSERT INTO kategori_seni(id,nama,jenis,tournament_id) VALUES(?,?,?,5)', [i,`${jenis} ${i}`, jenis])
  }
  for (let i=2;i<=11;i++) {
    sql.run('INSERT INTO pesilat(id,nama,kontingen_id,kelas_id,tournament_id) VALUES(?,?,?,?,5)', [i,`Atlet ${i}`,i,i<=7?3:5])
  }
  for (let i=4;i<=6;i++) {
    const category = i===5?6:i===6?5:4
    sql.run('INSERT INTO pesilat_seni(id,nama,kontingen_id,kategori_seni_id,tournament_id) VALUES(?,?,?,?,5)', [i,`Seni ${i}`,i,category])
    sql.run("INSERT INTO undian(id,type,tournament_id,kategori_seni_id) VALUES(?,'seni',5,?)",[i,category])
    sql.run('INSERT INTO peserta_undian(id,undian_id,pesilat_seni_id,nomor_undian) VALUES(?,?,?,1)',[i,i,i])
    sql.run("INSERT INTO pertandingan_seni(id,tournament_id,kategori_id,pesilat_seni_id,peserta_undian_id,nomor_pool,nomor_penampil,data_pertandingan) VALUES(?,5,?,?,?,1,?,'{}')",[i,category,i,i,String(i-3)])
  }
  for (const [id,kelas] of [[1,3],[2,5]]) {
    sql.run("INSERT INTO undian(id,type,tournament_id,kelas_id) VALUES(?,'tanding',5,?)",[id,kelas])
    sql.run('INSERT INTO peserta_undian(undian_id,pesilat_id,nomor_undian) SELECT ?,id,row_number() OVER (ORDER BY id) FROM pesilat WHERE kelas_id=?',[id,kelas])
  }
  for (const id of [1,2,3,4,13]) {
    const red = id===13?10:id*2
    sql.run("INSERT INTO pertandingan(id,tournament_id,kelas_id,ronde,jenis,nomor_gelanggang,nomor_partai,peserta_merah_id,peserta_biru_id) VALUES(?,5,?,1,'KUALIFIKASI',1,?,?,?)",[id,red>=8?5:3,String(id),red,red+1])
    sql.run('INSERT INTO kualifikasi(pertandingan_id,merah_id,biru_id) VALUES(?,?,?)',[id,red,red+1])
  }
  return { dir, dbFile, handle, close() { sql.close(); rmSync(dir,{recursive:true,force:true}) } }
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
