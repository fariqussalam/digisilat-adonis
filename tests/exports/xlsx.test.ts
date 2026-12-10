/**
 * XLSX bracket export smoke test.
 *
 * Uses small synthetic draw data (no DB) and a temp output dir, then re-opens
 * the produced workbook with exceljs to prove the file is a valid XLSX with the
 * legacy sheet set/cells. Also asserts the `B_<n>` bracket sheet is untouched
 * (formula drawing referencing `D_<n>`), matching the committed legacy exports.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import ExcelJS from 'exceljs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BracketExportError,
  buildBracketWorkbook,
  writeBracketXlsx,
  type BracketPesertaRow,
} from '../../src/exports/xlsx'
import { legacyExportedRelativePath } from '../../src/exports/filenames'

// Deliberately not in draw order: legacy writes by the template's column A,
// not by the input array order.
const PESERTA: BracketPesertaRow[] = [
  { nomor_undian: 3, nama: 'Cici Lestari', kontingen: 'Maros' },
  { nomor_undian: 1, nama: 'Andi Pratama', kontingen: 'Makassar' },
  { nomor_undian: 4, nama: 'Dodi Saputra', kontingen: 'Palu' },
  { nomor_undian: 2, nama: 'Budi Santoso', kontingen: 'Gowa' },
]

const INPUT = {
  tournamentNama: 'Pra Porda 2021',
  kelasNama: 'A Putra',
  pesertaUndian: PESERTA,
  bagan: { teams: [], results: [] },
}

const EXPECTED_BY_DRAW: Record<number, { nama: string; kontingen: string }> = {
  1: { nama: 'Andi Pratama', kontingen: 'Makassar' },
  2: { nama: 'Budi Santoso', kontingen: 'Gowa' },
  3: { nama: 'Cici Lestari', kontingen: 'Maros' },
  4: { nama: 'Dodi Saputra', kontingen: 'Palu' },
}

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'digisilat-xlsx-'))
  tempDirs.push(dir)
  return dir
}

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

function formulaCell(sheet: ExcelJS.Worksheet, address: string): ExcelJS.CellFormulaValue {
  const value = sheet.getCell(address).value
  if (!value || typeof value !== 'object' || !('formula' in value)) {
    throw new Error(`Expected ${sheet.name}!${address} to be a formula, got ${JSON.stringify(value)}`)
  }
  return value as ExcelJS.CellFormulaValue
}

async function captureExportError(promise: Promise<unknown>): Promise<BracketExportError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof BracketExportError) return error
    throw error
  }
  throw new Error('Expected a BracketExportError, but the call resolved')
}

describe('buildBracketWorkbook', () => {
  test(
    'fills D_<n> in draw order and keeps only D_<n>/B_<n>',
    async () => {
      const workbook = await buildBracketWorkbook(INPUT)

      // Same two-sheet set/order as the committed legacy export
      // (exported/Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx).
      expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['B_4', 'D_4'])

      const data = workbook.getWorksheet('D_4')
      expect(data).toBeDefined()
      if (!data) throw new Error('missing D_4')

      expect(data.getCell('A1').value).toBe('Nama Skema')
      expect(data.getCell('B1').value).toBe('SKEMA 4 PESERTA')
      expect(data.getCell('A2').value).toBe('No Undian')
      expect(data.getCell('B2').value).toBe('Nama')
      expect(data.getCell('C2').value).toBe('Kontingen')

      for (let row = 3; row <= 6; row++) {
        const draw = data.getCell(`A${row}`).value as number
        const expected = EXPECTED_BY_DRAW[draw]
        expect(data.getCell(`B${row}`).value).toBe(expected.nama)
        expect(data.getCell(`C${row}`).value).toBe(expected.kontingen)
      }

      // B_4 is the visual bracket: formulas into D_4, never written by legacy.
      const bracket = workbook.getWorksheet('B_4')
      expect(bracket).toBeDefined()
      if (!bracket) throw new Error('missing B_4')

      expect(formulaCell(bracket, 'B4').formula).toBe('D_4!B3')
      expect(formulaCell(bracket, 'B5').formula).toBe('D_4!C3')
      expect(formulaCell(bracket, 'B13').formula).toBe('D_4!B6')

      // ExcelJS preserves the template's cached results; legacy exports also
      // keep the stale "Pesilat 1" text until the viewer recalculates.
      expect(formulaCell(bracket, 'B4').result).toBe('Pesilat 1')
      // Legacy never wrote a direct value into the bracket sheet.
      expect(bracket.getCell('B4').value).toHaveProperty('formula')
    },
    60_000,
  )

  test(
    'throws a typed error for unsupported participant counts',
    async () => {
      const tooFew = await captureExportError(
        buildBracketWorkbook({
          ...INPUT,
          pesertaUndian: [PESERTA[1]],
        }),
      )
      expect(tooFew.code).toBe('NO_BRACKET_SHEET')
      expect(tooFew.message).toContain('D_2..D_50')

      const tooMany = await captureExportError(
        buildBracketWorkbook({
          ...INPUT,
          pesertaUndian: Array.from({ length: 51 }, (_, index) => ({
            nomor_undian: index + 1,
            nama: `Pesilat ${index + 1}`,
            kontingen: 'Kontingen',
          })),
        }),
      )
      expect(tooMany.code).toBe('NO_BRACKET_SHEET')
    },
    60_000,
  )

  test(
    'throws a typed error when a draw number has no peserta (legacy TypeError)',
    async () => {
      const danglingDraw = await captureExportError(
        buildBracketWorkbook({
          ...INPUT,
          // 4 peserta, but draw #4 is missing and #5 does not exist in D_4.
          pesertaUndian: [
            { nomor_undian: 1, nama: 'A', kontingen: 'X' },
            { nomor_undian: 2, nama: 'B', kontingen: 'X' },
            { nomor_undian: 3, nama: 'C', kontingen: 'X' },
            { nomor_undian: 5, nama: 'E', kontingen: 'X' },
          ],
        }),
      )
      expect(danglingDraw.code).toBe('MISSING_PESERTA')
      expect(danglingDraw.message).toContain('nomor_undian=4')
    },
    60_000,
  )
})

describe('writeBracketXlsx', () => {
  test(
    'writes exported/Bagan-…xlsx name into a temp dir and it re-opens',
    async () => {
      const dir = await makeTempDir()
      const now = new Date('2021-05-25T14:09:10Z')

      const result = await writeBracketXlsx(INPUT, { exportedDir: dir, now })

      expect(result.filename).toBe('Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx')
      expect(result.relativePath).toBe(
        'exported/Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx',
      )
      // The JSON/download contract is exactly `exported/<filename>`.
      expect(result.relativePath).toBe(legacyExportedRelativePath(result.filename))
      expect(result.absolutePath).toBe(join(dir, result.filename))

      const info = await stat(result.absolutePath)
      expect(info.size).toBeGreaterThan(4_000)

      // Re-open the produced file like a browser/Excel would.
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.readFile(result.absolutePath)
      expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['B_4', 'D_4'])
      const data = workbook.getWorksheet('D_4')
      expect(data?.getCell('B1').value).toBe('SKEMA 4 PESERTA')
      expect(data?.getCell('B6').value).toBe('Dodi Saputra')
      expect(data?.getCell('C6').value).toBe('Palu')
    },
    60_000,
  )

  test('rejects path separators in tournament/kelas names', async () => {
    const dir = await makeTempDir()
    const error = await captureExportError(
      writeBracketXlsx({ ...INPUT, tournamentNama: '../etc' }, { exportedDir: dir }),
    )
    expect(error.code).toBe('INVALID_EXPORT_NAME')
    expect(error.message).toContain('tournamentNama')
  })
})
