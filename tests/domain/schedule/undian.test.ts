/**
 * Draws (`undian`): deterministic Fisher–Yates, redraw semantics, lock,
 * page locals, `collectPesertaUndian`, XLSX structural parity and the hardened
 * `/file/download` path resolver.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import {
  addKelasWithPesilat,
  createScheduleDb,
  goldenTemplateBaganSetting,
  seedDraw,
  tempDir,
} from './helpers'
import {
  collectPesertaUndian,
  createSeededRng,
  DOWNLOAD_EXPORT_EXTENSIONS,
  downloadBasename,
  drawUndian,
  exportUndianXlsx,
  getUndianSeniPage,
  getUndianTandingPage,
  lockUndian,
  resolveDownloadTarget,
  shuffleArray,
  UndianError,
} from '../../../src/domain/undian'
import {
  createKategoriSeni,
  createPesilatSeni,
  findUndian,
  findOrCreateUndianSeni,
  listPesertaUndian,
  updatePesilat,
} from '../../../src/db/repos'

describe('deterministic RNG / Fisher–Yates', () => {
  it('createSeededRng is stable for a seed', () => {
    const rng = createSeededRng(42)
    expect([rng(), rng(), rng(), rng(), rng()]).toEqual([
      0.6011037519201636, 0.44829055899754167, 0.8524657934904099, 0.6697340414393693,
      0.17481389874592423,
    ])
  })

  it('shuffleArray is Durstenfeld: rng()=0 pulls the last item to the front', () => {
    const shuffled = shuffleArray(['a', 'b', 'c', 'd'], () => 0)
    expect(shuffled).toEqual(['b', 'c', 'd', 'a'])
  })

  it('shuffleArray is deterministic with the same seed', () => {
    const first = shuffleArray([1, 2, 3, 4, 5, 6, 7, 8], createSeededRng(7))
    const second = shuffleArray([1, 2, 3, 4, 5, 6, 7, 8], createSeededRng(7))
    expect(first).toEqual(second)
    expect([...first].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })
})

describe('POST /undian/undi semantics', () => {
  it('writes a 1..n permutation, draw_count=1, and a re-draw replaces it', () => {
    const db = createScheduleDb()
    const { kelasId, pesilatIds } = addKelasWithPesilat(db, 5, 'Draw')
    drawUndian({ kategori: kelasId, type: 'tanding' }, { id: db.tournamentId }, {
      rng: createSeededRng(3),
      database: db.handle.db,
    })

    let undian = findUndian(1, db.handle.db)!
    expect(undian.draw_count).toBe(1)
    let rows = listPesertaUndian(undian.id, db.handle.db)
    expect(rows.map((row) => row.nomor_undian).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5])
    expect(new Set(rows.map((row) => row.pesilat_id))).toEqual(new Set(pesilatIds))

    // Re-draw with the same seed yields the same permutation but bumps draw_count.
    drawUndian({ kategori: kelasId, type: 'tanding' }, { id: db.tournamentId }, {
      rng: createSeededRng(3),
      database: db.handle.db,
    })
    undian = findUndian(undian.id, db.handle.db)!
    expect(undian.draw_count).toBe(2)
    rows = listPesertaUndian(undian.id, db.handle.db)
    expect(rows.map((row) => row.nomor_undian).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5])

    // Re-draw with another seed produces a different permutation (deterministic).
    drawUndian({ kategori: kelasId, type: 'tanding' }, { id: db.tournamentId }, {
      rng: createSeededRng(99),
      database: db.handle.db,
    })
    const after = listPesertaUndian(undian.id, db.handle.db)
    expect(after.map((row) => row.pesilat_id)).not.toEqual(rows.map((row) => row.pesilat_id))
    db.close()
  })

  it('deletes stale peserta rows on redraw (documented deviation)', () => {
    const db = createScheduleDb()
    const first = addKelasWithPesilat(db, 4, 'Stale')
    const other = addKelasWithPesilat(db, 1, 'Other')
    seedDraw(db, first.kelasId, first.pesilatIds, 11)
    expect(listPesertaUndian(1, db.handle.db).length).toBe(4)

    // One athlete moves class; legacy left the stale draw row behind forever.
    updatePesilat(first.pesilatIds[0]!, { kelas_id: other.kelasId }, db.handle.db)
    drawUndian({ kategori: first.kelasId, type: 'tanding' }, { id: db.tournamentId }, {
      rng: createSeededRng(11),
      database: db.handle.db,
    })
    const rows = listPesertaUndian(1, db.handle.db)
    expect(rows.length).toBe(3)
    expect(rows.some((row) => row.pesilat_id === first.pesilatIds[0])).toBe(false)
    db.close()
  })

  it('a locked draw is not modified', () => {
    const db = createScheduleDb()
    const { kelasId, pesilatIds } = addKelasWithPesilat(db, 4, 'Locked')
    seedDraw(db, kelasId, pesilatIds, 21)
    const before = listPesertaUndian(1, db.handle.db).map((row) => [row.pesilat_id, row.nomor_undian])
    lockUndian(1, db.handle.db)

    drawUndian({ kategori: kelasId, type: 'tanding' }, { id: db.tournamentId }, {
      rng: createSeededRng(22),
      database: db.handle.db,
    })
    const after = listPesertaUndian(1, db.handle.db).map((row) => [row.pesilat_id, row.nomor_undian])
    expect(after).toEqual(before)
    expect(findUndian(1, db.handle.db)!.draw_count).toBe(0)
    db.close()
  })

  it('draws the seni pool with pesilat_seni ids', () => {
    const db = createScheduleDb()
    const kategori = createKategoriSeni(
      { tournament_id: db.tournamentId, nama: 'Seni Tunggal', jenis: 'TUNGGAL' },
      db.handle.db,
    )
    for (let index = 0; index < 3; index++) {
      createPesilatSeni(
        {
          tournament_id: db.tournamentId,
          kategori_seni_id: kategori.id,
          kontingen_id: db.kontingenId,
          nama: `Seniman ${index + 1}`,
        },
        db.handle.db,
      )
    }
    drawUndian({ kategori: kategori.id, type: 'seni' }, { id: db.tournamentId }, {
      rng: createSeededRng(4),
      database: db.handle.db,
    })
    const undian = findOrCreateUndianSeni(db.tournamentId, kategori.id, db.handle.db)
    expect(undian.type).toBe('seni')
    expect(undian.draw_count).toBe(1)
    const rows = listPesertaUndian(undian.id, db.handle.db)
    expect(rows.length).toBe(3)
    expect(rows.every((row) => row.pesilat_seni_id !== null && row.pesilat_id === null)).toBe(true)
    db.close()
  })

  it('rejects a missing/invalid kategori', () => {
    const db = createScheduleDb()
    expect(() => drawUndian({ kategori: null, type: 'tanding' }, { id: db.tournamentId }, { database: db.handle.db })).toThrow(UndianError)
    expect(() => drawUndian({ kategori: 999, type: 'tanding' }, { id: db.tournamentId }, { database: db.handle.db })).toThrow(UndianError)
    db.close()
  })
})

describe('draw page locals', () => {
  it('tanding: base render has only kelasList; selected class has the legacy keys', () => {
    const db = createScheduleDb()
    const { kelasId, pesilatIds } = addKelasWithPesilat(db, 3, 'Page')
    const base = getUndianTandingPage(db.tournamentId, null, db.handle.db)
    expect(Object.keys(base)).toEqual(['kelasList'])
    expect(base.kelasList.length).toBe(1)

    const noDraw = getUndianTandingPage(db.tournamentId, String(kelasId), db.handle.db)
    expect(noDraw.kelas).toBe(String(kelasId))
    expect(noDraw.undian).toBeNull()
    expect(noDraw.pesilatList!.length).toBe(3)
    expect(noDraw.jumlahPeserta).toBe(3)
    expect(noDraw.templateBagan).toBeUndefined()
    expect(noDraw.pesilatList!.every((pesilat) => pesilat.nomor_undian === undefined)).toBe(true)

    const draw = seedDraw(db, kelasId, pesilatIds, 8)
    const page = getUndianTandingPage(db.tournamentId, String(kelasId), db.handle.db)
    expect(page.undian!.id).toBe(draw.undianId)
    expect(page.templateBagan).toBe(goldenTemplateBaganSetting())
    expect(page.pesilatNamaList).toEqual(page.pesilatList!.map((pesilat) => pesilat.nama))
    for (const pesilat of page.pesilatList!) {
      expect(pesilat.nomor_undian).toBe(draw.nomorByPesilat[pesilat.id]!)
      expect(pesilat.kelas!.id).toBe(kelasId)
      expect(pesilat.kontingen!.nama).toBe('Kontingen Uji')
    }
    db.close()
  })

  it('seni: kategori page carries kategoriSeni + kontingen', () => {
    const db = createScheduleDb()
    const kategori = createKategoriSeni(
      { tournament_id: db.tournamentId, nama: 'Seni Regu', jenis: 'REGU' },
      db.handle.db,
    )
    createPesilatSeni(
      {
        tournament_id: db.tournamentId,
        kategori_seni_id: kategori.id,
        kontingen_id: db.kontingenId,
        nama: 'Regu A',
      },
      db.handle.db,
    )
    const page = getUndianSeniPage(db.tournamentId, String(kategori.id), db.handle.db)
    expect(page.kategori).toBe(String(kategori.id))
    expect(page.pesilatList!.length).toBe(1)
    expect(page.pesilatList![0]!.kategoriSeni!.nama).toBe('Seni Regu')
    expect(page.pesilatList![0]!.kontingen!.nama).toBe('Kontingen Uji')
    expect(page.undian).toBeNull()
    expect(getUndianSeniPage(db.tournamentId, null, db.handle.db).kategoriSeniList.length).toBe(1)
    db.close()
  })
})

describe('collectPesertaUndian + XLSX export', () => {
  it('collects the legacy row shape and writes D_<n>/B_<n> only', async () => {
    const db = createScheduleDb()
    const { kelasId, pesilatIds } = addKelasWithPesilat(db, 4, 'Export')
    const draw = seedDraw(db, kelasId, pesilatIds, 13)

    const collected = collectPesertaUndian(draw.undianId, db.handle.db)
    expect(collected.length).toBe(4)
    expect(Object.keys(collected[0]!)).toEqual(['pesilat_id', 'nomor_undian', 'nama', 'kontingen'])
    const byNomor = new Map(collected.map((row) => [row.nomor_undian, row]))
    expect(byNomor.get(1)!.pesilat_id).toBe(draw.peserta[0]!)

    const exportedDir = tempDir('digisilat-xlsx-')
    const result = await exportUndianXlsx(draw.undianId, db.handle.db, {
      now: new Date('2021-06-16T17:30:24+07:00'),
      exportedDir,
    })
    expect(result.relativePath).toBe('exported/Bagan-Turnamen Uji-Export-20210616173024.xlsx')
    expect(result.filename).toBe('Bagan-Turnamen Uji-Export-20210616173024.xlsx')
    expect(readFileSync(result.absolutePath).subarray(0, 2).toString()).toBe('PK')

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(join(exportedDir, result.filename))
    expect(workbook.worksheets.map((sheet) => sheet.name).sort()).toEqual(['B_4', 'D_4'])
    const dataSheet = workbook.getWorksheet('D_4')!
    for (let nomor = 1; nomor <= 4; nomor++) {
      const row = dataSheet.getRow(nomor + 2)
      const peserta = byNomor.get(nomor)!
      expect(row.getCell('A').value).toBe(nomor)
      expect(row.getCell('B').value).toBe(peserta.nama)
      expect(row.getCell('C').value).toBe(peserta.kontingen)
    }
    db.close()
  })

  it('a seni draw cannot be exported through the tanding xlsx flow', async () => {
    const db = createScheduleDb()
    const kategori = createKategoriSeni(
      { tournament_id: db.tournamentId, nama: 'Seni Ganda', jenis: 'GANDA' },
      db.handle.db,
    )
    const undian = findOrCreateUndianSeni(db.tournamentId, kategori.id, db.handle.db)
    await expect(exportUndianXlsx(undian.id, db.handle.db, { exportedDir: tempDir() })).rejects.toBeInstanceOf(
      UndianError,
    )
    db.close()
  })
})

describe('hardened /file/download resolver', () => {
  const roots = { exportedDir: '/srv/exported', uploadsDir: '/srv/public/uploads' }

  it('accepts only exported/<basename> (xlsx/docx/pdf) and public/uploads/<basename>', () => {
    expect(resolveDownloadTarget('exported/Bagan-a.xlsx', roots)).toBe('/srv/exported/Bagan-a.xlsx')
    expect(resolveDownloadTarget('exported/jadwal.docx', roots)).toBe('/srv/exported/jadwal.docx')
    expect(resolveDownloadTarget('exported/sheet.pdf', roots)).toBe('/srv/exported/sheet.pdf')
    expect(resolveDownloadTarget('public/uploads/logo.png', roots)).toBe('/srv/public/uploads/logo.png')
    expect(resolveDownloadTarget('/uploads/logo.png', roots)).toBe('/srv/public/uploads/logo.png')
    expect(DOWNLOAD_EXPORT_EXTENSIONS).toEqual(['.xlsx', '.docx', '.pdf'])
  })

  it('rejects traversal, absolute paths, arbitrary dirs and unexpected extensions', () => {
    const rejected = [
      '',
      null,
      undefined,
      '.env',
      '../../.env',
      'database/digisilat.sqlite',
      'exported/../data/digisilat.sqlite',
      'exported/..%2Fdata.sqlite',
      'exported/sub/dir/a.xlsx',
      '/etc/passwd',
      'exported/.env',
      'exported/a.exe',
      'uploads/../.env',
      'public/uploads/../.env',
      'exported/a.xlsx\0.png',
      'exported\\a.xlsx',
    ]
    for (const value of rejected) {
      expect(resolveDownloadTarget(value as string | null | undefined, roots)).toBeNull()
    }
  })

  it('downloadBasename returns the last path component', () => {
    expect(downloadBasename('/srv/exported/Bagan a.xlsx')).toBe('Bagan a.xlsx')
    expect(downloadBasename('C:\\tmp\\file.docx')).toBe('file.docx')
  })
})
