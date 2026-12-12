/**
 * Example data for development and tests: three tournaments, the first one
 * active with kontingen, kelas, Seni categories, entrants, draws and matches.
 * All names are fictional.
 *
 *   bun run db:seed        seed the configured database (must be empty)
 */
import type { Database } from 'bun:sqlite'
import { closeDb, openDb } from './client'
import { runMigrations } from './migrate'

export function seedExample(sql: Database): void {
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
}

if (import.meta.main) {
  const { client, db } = openDb()
  runMigrations(db)
  const count = client.query<{ n: number }, []>('SELECT count(*) AS n FROM tournament').get()?.n ?? 0
  if (count > 0) {
    console.error('[db:seed] database already has tournaments; seed an empty database')
    process.exit(1)
  }
  client.transaction(() => seedExample(client))()
  console.log('[db:seed] example data inserted')
  closeDb()
}
