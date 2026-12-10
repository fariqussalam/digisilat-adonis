/**
 * Legacy export file-name contract (audit 01 §13, audit 07 §4.5).
 *
 * These strings are consumed by the browser (`digisilat-admin.js` posts the
 * XLSX name back to `/file/download`) and by the DOCX attachment headers, so
 * they are asserted literally — including the timestamp formats and the legacy
 * space in `jadwal-tanding-gelanggang -<n>-….docx`.
 */
import { describe, expect, test } from 'bun:test'
import {
  bracketXlsxFilename,
  bracketXlsxRelativePath,
  formatLegacyExportTimestamp,
  jadwalSeniAllPoolFilename,
  jadwalSeniPoolFilename,
  jadwalTandingAllFilename,
  jadwalTandingGelanggangFilename,
  legacyExportedRelativePath,
} from '../../src/exports/filenames'

// 2021-05-25T14:09:10Z == 2021-05-25 21:09:10 Asia/Jakarta — matches the
// committed legacy oracle output `exported/Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx`.
const LEGACY_DATE = new Date('2021-05-25T14:09:10Z')

describe('xlsx bracket file name', () => {
  test('formats YYYYMMDDHHmmss in Asia/Jakarta', () => {
    expect(formatLegacyExportTimestamp(LEGACY_DATE)).toBe('20210525210910')
    // Midnight must be 00, not 24 (hourCycle h23).
    expect(formatLegacyExportTimestamp(new Date('2021-05-25T17:00:00Z'))).toBe('20210526000000')
  })

  test('formats every field with two digits', () => {
    expect(formatLegacyExportTimestamp(new Date('2021-01-02T00:03:04Z'))).toBe('20210102070304')
  })

  test('is independent from the process TZ', () => {
    // Explicit IANA zone; tests/setup.ts sets TZ too, but CI must not matter.
    expect(formatLegacyExportTimestamp(LEGACY_DATE, 'UTC')).toBe('20210525140910')
  })

  test('builds Bagan-<turnamen>-<kelas>-<stamp>.xlsx and the legacy exported/ path', () => {
    const filename = bracketXlsxFilename('Pra Porda 2021', 'A Putra', LEGACY_DATE)
    expect(filename).toBe('Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx')
    expect(bracketXlsxRelativePath('Pra Porda 2021', 'A Putra', LEGACY_DATE)).toBe(
      'exported/Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx',
    )
    expect(
      legacyExportedRelativePath(
        bracketXlsxFilename('Pra Porda 2021', 'A Putra', LEGACY_DATE),
      ),
    ).toBe('exported/Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx')
  })
})

describe('docx attachment file names', () => {
  test('jadwal tanding all uses epoch milliseconds', () => {
    expect(jadwalTandingAllFilename(1622012345678)).toBe('jadwal-tanding-1622012345678.docx')
  })

  test('jadwal tanding per gelanggang keeps the legacy space before the hyphen', () => {
    expect(jadwalTandingGelanggangFilename(1, 1622012345678)).toBe(
      'jadwal-tanding-gelanggang -1-1622012345678.docx',
    )
  })

  test('seni pool prints', () => {
    expect(jadwalSeniPoolFilename(3)).toBe('pool-3.docx')
    expect(jadwalSeniPoolFilename('4')).toBe('pool-4.docx')
    expect(jadwalSeniAllPoolFilename()).toBe('jadwal-seni.docx')
  })
})
