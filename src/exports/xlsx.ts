import ExcelJS from 'exceljs'
import { bracketXlsxFilename } from './filenames'
import type { TemplateBagan } from '../service/bracket'

export class BracketExportError extends Error {}

export interface BracketXlsxResult {
  filename: string
  bytes: Uint8Array
}

export async function writeBracketXlsx(input: {
  tournamentNama: string
  kelasNama: string
  pesertaUndian: { nomor_undian: string | number; nama: string; kontingen: string }[]
}, bracket: TemplateBagan, now?: Date): Promise<BracketXlsxResult> {
  const { tournamentNama, kelasNama, pesertaUndian } = input
  const n = pesertaUndian.length
  const book = new ExcelJS.Workbook()
  const data = book.addWorksheet('D_' + n)
  data.columns = [{ width: 12 }, { width: 38 }, { width: 36 }]
  data.addRow([tournamentNama, kelasNama])
  data.addRow(['Undian', 'Pesilat', 'Kontingen']).font = { bold: true }
  const byNumber = new Map(pesertaUndian.map(row => [Number(row.nomor_undian), row]))
  for (let i = 1; i <= n; i++) {
    const row = byNumber.get(i)
    if (!row) throw new BracketExportError('Nomor undian tidak lengkap.')
    data.addRow([i, row.nama, row.kontingen])
  }

  const sheet = book.addWorksheet('B_' + n, {
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToHeight: 1, fitToWidth: 1 },
  })
  sheet.getCell('A1').value = tournamentNama + ' — ' + kelasNama
  sheet.getCell('A1').font = { bold: true, size: 14 }
  const entrants = bracket.matchups.flat()
  const rounds = Math.log2(entrants.length)
  // Each winner sits halfway between the two rows feeding that match.
  for (let round = 0; round <= rounds; round++) {
    const col = 1 + round * 2
    sheet.getColumn(col).width = 32
    sheet.getColumn(col + 1).width = 3
    const step = 4 * 2 ** round
    for (let i = 0; i < entrants.length / 2 ** round; i++) {
      const row = 2 + step / 2 + step * i
      const name = sheet.getCell(row, col)
      name.border = { bottom: { style: 'thin' } }
      if (round === 0) {
        const number = Number(entrants[i]?.split(':')[1])
        const person = byNumber.get(number)
        if (person) {
          name.value = { formula: data.name + '!B' + (number + 2), result: person.nama }
          sheet.getCell(row + 1, col).value = { formula: data.name + '!C' + (number + 2), result: person.kontingen }
        } else name.value = 'BYE'
      }
      if (round < rounds && i % 2 === 0) {
        for (let r = row + 1; r <= row + step; r++) {
          sheet.getCell(r, col + 1).border = { left: { style: 'thin' }, ...(r === row + step / 2 ? { bottom: { style: 'thin' } } : {}) }
        }
      }
    }
  }
  return {
    filename: bracketXlsxFilename(tournamentNama, kelasNama, now).replace(/[\\/\r\n]/g, '_'),
    bytes: new Uint8Array(await book.xlsx.writeBuffer()),
  }
}
