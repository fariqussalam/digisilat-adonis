/**
 * Route manifest — generated verbatim from legacy/start/routes.js.
 *
 * This file is the frozen HTTP contract (paths, methods, handler names).
 * Do NOT hand-edit: regenerate with scripts/gen-routes.ts if the legacy
 * route table ever needs to be re-derived.
 */

export type RouteMethod = 'GET' | 'POST'

export interface RouteDef {
  readonly method: RouteMethod
  readonly path: string
  /** `Controller.action`, or `view:<name>` for the static index page. */
  readonly handler: string
  /** Originating line in legacy/start/routes.js (provenance only). */
  readonly source: string
}

export const routes: readonly RouteDef[] = [
  { method: 'GET', path: '/', handler: 'view:index', source: 'legacy/start/routes.js:23' },
  { method: 'GET', path: '/file/download', handler: 'FileController.download', source: 'legacy/start/routes.js:24' },
  { method: 'GET', path: '/tournament', handler: 'TournamentController.index', source: 'legacy/start/routes.js:29' },
  { method: 'GET', path: '/tournament/create', handler: 'TournamentController.create', source: 'legacy/start/routes.js:30' },
  { method: 'POST', path: '/tournament/save', handler: 'TournamentController.save', source: 'legacy/start/routes.js:31' },
  { method: 'GET', path: '/tournament/edit/:id', handler: 'TournamentController.edit', source: 'legacy/start/routes.js:32' },
  { method: 'POST', path: '/tournament/update', handler: 'TournamentController.update', source: 'legacy/start/routes.js:33' },
  { method: 'POST', path: '/tournament/delete', handler: 'TournamentController.delete', source: 'legacy/start/routes.js:34' },
  { method: 'POST', path: '/tournament/activate', handler: 'TournamentController.activate', source: 'legacy/start/routes.js:35' },
  { method: 'GET', path: '/tournament/seed/:id', handler: 'TournamentController.seed', source: 'legacy/start/routes.js:36' },
  { method: 'GET', path: '/tournament/delete-data', handler: 'TournamentController.deleteData', source: 'legacy/start/routes.js:37' },
  { method: 'GET', path: '/kategori', handler: 'KategoriController.index', source: 'legacy/start/routes.js:42' },
  { method: 'POST', path: '/kategori/save', handler: 'KategoriController.save', source: 'legacy/start/routes.js:43' },
  { method: 'POST', path: '/kategori/update', handler: 'KategoriController.update', source: 'legacy/start/routes.js:44' },
  { method: 'POST', path: '/kategori/delete', handler: 'KategoriController.delete', source: 'legacy/start/routes.js:45' },
  { method: 'GET', path: '/kategori-seni/create', handler: 'KategoriController.createSeni', source: 'legacy/start/routes.js:46' },
  { method: 'POST', path: '/kategori-seni/save', handler: 'KategoriController.saveSeni', source: 'legacy/start/routes.js:47' },
  { method: 'GET', path: '/kategori-seni/edit/:id', handler: 'KategoriController.editSeni', source: 'legacy/start/routes.js:48' },
  { method: 'POST', path: '/kategori-seni/update', handler: 'KategoriController.updateSeni', source: 'legacy/start/routes.js:49' },
  { method: 'GET', path: '/kategori-seni/delete/:id', handler: 'KategoriController.deleteSeni', source: 'legacy/start/routes.js:50' },
  { method: 'GET', path: '/kategori-seni/manual-update', handler: 'KategoriController.manualUpdateKategori', source: 'legacy/start/routes.js:51' },
  { method: 'GET', path: '/peserta/tanding', handler: 'PesertaController.tanding', source: 'legacy/start/routes.js:56' },
  { method: 'GET', path: '/peserta/seni', handler: 'PesertaController.seni', source: 'legacy/start/routes.js:57' },
  { method: 'GET', path: '/peserta/official', handler: 'PesertaController.official', source: 'legacy/start/routes.js:58' },
  { method: 'GET', path: '/peserta/create/:type', handler: 'PesertaController.create', source: 'legacy/start/routes.js:59' },
  { method: 'GET', path: '/peserta/edit/:type/:id', handler: 'PesertaController.edit', source: 'legacy/start/routes.js:60' },
  { method: 'POST', path: '/peserta/save/:type', handler: 'PesertaController.save', source: 'legacy/start/routes.js:61' },
  { method: 'POST', path: '/peserta/update/:type', handler: 'PesertaController.update', source: 'legacy/start/routes.js:62' },
  { method: 'POST', path: '/peserta/delete/:type', handler: 'PesertaController.delete', source: 'legacy/start/routes.js:63' },
  { method: 'GET', path: '/peserta/create-group/:type', handler: 'PesertaController.createGroup', source: 'legacy/start/routes.js:64' },
  { method: 'POST', path: '/peserta/save-group/:type', handler: 'PesertaController.saveGroup', source: 'legacy/start/routes.js:65' },
  { method: 'GET', path: '/peserta/create-group-seni', handler: 'PesertaController.createSeniGroup', source: 'legacy/start/routes.js:66' },
  { method: 'POST', path: '/peserta/save-group-seni', handler: 'PesertaController.saveSeniGroup', source: 'legacy/start/routes.js:67' },
  { method: 'GET', path: '/undian/tanding', handler: 'UndianController.tanding', source: 'legacy/start/routes.js:72' },
  { method: 'GET', path: '/undian/seni', handler: 'UndianController.seni', source: 'legacy/start/routes.js:73' },
  { method: 'GET', path: '/undian/bagan', handler: 'UndianController.bagan', source: 'legacy/start/routes.js:74' },
  { method: 'POST', path: '/undian/undi', handler: 'UndianController.undi', source: 'legacy/start/routes.js:75' },
  { method: 'POST', path: '/undian/export', handler: 'UndianController.exportExcel', source: 'legacy/start/routes.js:76' },
  { method: 'GET', path: '/undian/lock', handler: 'UndianController.kunciUndian', source: 'legacy/start/routes.js:77' },
  { method: 'GET', path: '/pertandingan/generate-jadwal', handler: 'JadwalTandingController.generateJadwal', source: 'legacy/start/routes.js:85' },
  { method: 'GET', path: '/pertandingan/jadwal/tanding', handler: 'JadwalTandingController.jadwalTanding', source: 'legacy/start/routes.js:86' },
  { method: 'POST', path: '/pertandingan/jadwal/update-gelanggang', handler: 'JadwalTandingController.updateGelanggang', source: 'legacy/start/routes.js:87' },
  { method: 'POST', path: '/pertandingan/jadwal/update-partai', handler: 'JadwalTandingController.updatePartai', source: 'legacy/start/routes.js:88' },
  { method: 'GET', path: '/pertandingan/bracket-info', handler: 'JadwalTandingController.bracketInfo', source: 'legacy/start/routes.js:89' },
  { method: 'POST', path: '/pertandingan/bracket-info', handler: 'JadwalTandingController.bracketInfo', source: 'legacy/start/routes.js:90' },
  { method: 'GET', path: '/pertandingan/rekap-juara', handler: 'JadwalTandingController.rekapJuara', source: 'legacy/start/routes.js:91' },
  { method: 'POST', path: '/pertandingan/rekap-juara', handler: 'JadwalTandingController.rekapJuara', source: 'legacy/start/routes.js:92' },
  { method: 'GET', path: '/pertandingan/rekap-medali', handler: 'JadwalTandingController.rekapMedali', source: 'legacy/start/routes.js:93' },
  { method: 'POST', path: '/pertandingan/rekap-medali', handler: 'JadwalTandingController.rekapMedali', source: 'legacy/start/routes.js:94' },
  { method: 'GET', path: '/pertandingan/jadwal/reset-gelanggang', handler: 'JadwalTandingController.resetGelanggang', source: 'legacy/start/routes.js:95' },
  { method: 'GET', path: '/pertandingan/rekap-medali-seni', handler: 'JadwalTandingController.rekapSeni', source: 'legacy/start/routes.js:96' },
  { method: 'POST', path: '/pertandingan/rekap-medali-seni', handler: 'JadwalTandingController.rekapSeni', source: 'legacy/start/routes.js:97' },
  { method: 'GET', path: '/pertandingan/get-nilai', handler: 'JadwalTandingController.getNilai', source: 'legacy/start/routes.js:98' },
  { method: 'GET', path: '/pertandingan/generate-jadwal-seni', handler: 'JadwalSeniController.generateJadwalSeni', source: 'legacy/start/routes.js:102' },
  { method: 'GET', path: '/pertandingan/jadwal/seni', handler: 'JadwalSeniController.jadwalSeni', source: 'legacy/start/routes.js:103' },
  { method: 'POST', path: '/pertandingan/jadwal/update-pool', handler: 'JadwalSeniController.updatePool', source: 'legacy/start/routes.js:104' },
  { method: 'POST', path: '/pertandingan/jadwal/update-partai-seni', handler: 'JadwalSeniController.updatePartaiSeni', source: 'legacy/start/routes.js:105' },
  { method: 'GET', path: '/pertandingan/jadwal/reset-pool', handler: 'JadwalSeniController.resetPool', source: 'legacy/start/routes.js:106' },
  { method: 'GET', path: '/pertandingan/jadwal/reset-penampil', handler: 'JadwalSeniController.resetNomorPenampil', source: 'legacy/start/routes.js:107' },
  { method: 'GET', path: '/pertandingan/cetak-jadwal/pool/:nomor_pool', handler: 'JadwalSeniController.cetakJadwal', source: 'legacy/start/routes.js:108' },
  { method: 'GET', path: '/pertandingan/lihat-jadwal/pool/:nomor_pool', handler: 'JadwalSeniController.lihatJadwal', source: 'legacy/start/routes.js:109' },
  { method: 'GET', path: '/pertandingan/cetak-jadwal/all-pool', handler: 'JadwalSeniController.cetakSemuaJadwal', source: 'legacy/start/routes.js:110' },
  { method: 'GET', path: '/pertandingan/cetak-jadwal-tanding/all', handler: 'JadwalTandingController.cetakSemuaJadwal', source: 'legacy/start/routes.js:111' },
  { method: 'GET', path: '/pertandingan/cetak-jadwal-gelanggang', handler: 'JadwalTandingController.cetakJadwal', source: 'legacy/start/routes.js:112' },
  { method: 'POST', path: '/pertandingan/jadwal/mulai-pertandingan', handler: 'TandingController.mulaiPertandingan', source: 'legacy/start/routes.js:117' },
  { method: 'GET', path: '/tanding/gelanggang/:nomor_gelanggang', handler: 'TandingController.gelanggang', source: 'legacy/start/routes.js:118' },
  { method: 'GET', path: '/tanding/gelanggang/:nomor_gelanggang/:halaman', handler: 'TandingController.halaman', source: 'legacy/start/routes.js:119' },
  { method: 'POST', path: '/tanding/pengumuman-pemenang', handler: 'TandingController.pengumumanPemenang', source: 'legacy/start/routes.js:120' },
  { method: 'POST', path: '/tanding/pengumuman-pemenang-baru', handler: 'TandingController.pengumumanPemenangBaru', source: 'legacy/start/routes.js:121' },
  { method: 'POST', path: '/pertandingan/export-pdf', handler: 'TandingController.exportToPdf', source: 'legacy/start/routes.js:122' },
  { method: 'POST', path: '/seni/jadwal/mulai-pertandingan', handler: 'SeniController.mulaiPertandingan', source: 'legacy/start/routes.js:127' },
  { method: 'GET', path: '/seni/pool/:nomor_pool', handler: 'SeniController.pool', source: 'legacy/start/routes.js:128' },
  { method: 'GET', path: '/seni/pool/:nomor_pool/:halaman', handler: 'SeniController.halaman', source: 'legacy/start/routes.js:129' },
]

/** handler name -> first registered path pattern (GET/WEB routes win). */
export const routePaths: ReadonlyMap<string, string> = new Map(
  routes.map((r) => [r.handler, r.path]),
)

