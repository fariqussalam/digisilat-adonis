/**
 * XLSX bracket export — parity port of `UndianController.exportExcel`
 * (`legacy/app/Controllers/Http/UndianController.js:147-199`).
 *
 * What legacy actually did (verified against the committed legacy outputs in
 * `exported/Bagan-*.xlsx`):
 *
 *  1. Read `templates/template-bagan-digisilat.xlsx` (98 sheets: `B_2`..`B_50`
 *     and `D_2`..`D_50`).
 *  2. Pick `D_<n>` where `n = peserta.length` (2..50 only; anything else made
 *     legacy log "No Sheet Found" and return an empty 200).
 *  3. For every existing row with `rowNumber > 2` of `D_<n>`, read the draw
 *     number from column A and write `B = peserta.nama`, `C = peserta.kontingen`
 *     for the peserta whose `nomor_undian` matches it. Row order is therefore
 *     the template's draw order, never the input array order.
 *  4. Delete every sheet except `D_<n>` and `B_<n>`.
 *  5. Write `exported/Bagan-<turnamen.nama>-<kelas.nama>-<YYYYMMDDHHmmss>.xlsx`
 *     (Asia/Jakarta timestamp, see `./filenames.ts`).
 *
 * What legacy did NOT do: it never wrote a single cell of the `B_<n>` bracket
 * sheet. That sheet is a *formula drawing*: cells reference the data sheet
 * (e.g. `B_4!B4 = D_4!B3`, `B_4!B5 = D_4!C3`), so the visual bracket follows
 * `D_<n>` once the workbook is opened/recalculated. ExcelJS preserves formulas
 * and their cached `<v>` results verbatim; legacy exports therefore keep the
 * template's stale cached text (`"Pesilat 1"`, `"Kontingen 1"`) in the cached
 * values, and so do we — this is byte/structure parity, not a bug introduced
 * here. `bagan` is accepted for API symmetry (callers have it) but, like
 * legacy, is not written into the workbook.
 *
 * Deliberate deviations from legacy (documented in plan §6 / §0):
 *  - an unsupported participant count or a draw number with no matching peserta
 *    throws a typed `BracketExportError` instead of returning `null` / throwing
 *    `TypeError: Cannot read property 'nama' of undefined`;
 *  - tournament/kelas names containing path separators are rejected instead of
 *    being concatenated into the output path (legacy allowed path traversal);
 *  - the output directory is created if missing (legacy required `exported/`).
 *
 * Library-version caveat (verified against `exported/Bagan-Pra Porda 2021-*.xlsx`):
 * the rewrite pins exceljs 4.4.0, legacy ran 4.2.1. Re-saving the same template
 * yields identical cell values/formulas and semantically equal borders/fills/
 * fonts, but the package is not byte-identical: 4.4 does not read/write
 * `xl/theme/theme1.xml`, the template's `<alignment … wrapText="false">` is
 * written without the `wrapText`/`shrinkToFit` attributes that 4.2.1 emitted as
 * `1`, and `<sheetView>`/`<pageSetup>` serialisation differs. Cell-by-cell
 * comparison for n=4 showed 0 value/formula diffs. If visual export parity
 * requires the legacy cell wrapping, it must be restored explicitly (P3/P6
 * export-parity work) rather than assumed here.
 */
import { constants } from 'node:fs'
import { access, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { config } from '../config'
import {
  bracketXlsxFilename,
  bracketXlsxRelativePath,
} from './filenames'

/** Template workbook shipped read-only in `templates/` (never copied/bundled). */
export const BRACKET_TEMPLATE_FILE = 'template-bagan-digisilat.xlsx'

/** Template sheets exist only for these participant counts (`D_2`..`D_50`). */
export const BRACKET_MIN_PESERTA = 2
export const BRACKET_MAX_PESERTA = 50

/** First data row of `D_<n>`; rows 1-2 are the sheet title/header. */
const FIRST_DATA_ROW = 3

/**
 * One row of the legacy `collectPesertaUndian()` result
 * (`UndianService.js:84-103`). Extra columns (`pesilat_id`) are ignored.
 */
export interface BracketPesertaRow {
  /** Draw number, matched against column A of `D_<n>` (legacy used `==`). */
  nomor_undian: number | string
  nama: string
  kontingen: string
}

export interface BracketWorkbookInput {
  tournamentNama: string
  kelasNama: string
  pesertaUndian: readonly BracketPesertaRow[]
  /**
   * `jquery.bracket` payload available at the call site (legacy `bagan`).
   * Unused: legacy export writes only the `D_<n>` data sheet.
   */
  bagan?: unknown
}

export interface BuildBracketWorkbookOptions {
  /** Defaults to `config.paths.templates` (tests may override). */
  templatesDir?: string
}

export type BracketExportErrorCode =
  | 'NO_BRACKET_SHEET'
  | 'MISSING_PESERTA'
  | 'INVALID_EXPORT_NAME'

/** Typed failure so HTTP handlers can turn it into whatever the legacy UI needs. */
export class BracketExportError extends Error {
  readonly code: BracketExportErrorCode

  constructor(code: BracketExportErrorCode, message: string) {
    super(message)
    this.name = 'BracketExportError'
    this.code = code
  }
}

export interface WriteBracketXlsxOptions extends BuildBracketWorkbookOptions {
  /**
   * Directory to write into. Defaults to `config.paths.exported`; tests pass a
   * temp dir. `relativePath` in the result always keeps the legacy `exported/`
   * prefix because that string is what the JSON API and `/file/download` see.
   */
  exportedDir?: string
  /** Injectable clock for deterministic file names in tests. */
  now?: Date
}

export interface BracketXlsxResult {
  /** Basename, e.g. `Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx`. */
  filename: string
  /** Legacy path string returned as JSON `filename`, e.g. `exported/Bagan-….xlsx`. */
  relativePath: string
  /** Absolute path of the file that was written. */
  absolutePath: string
}

function hasPathSeparator(value: string): boolean {
  return value.includes('/') || value.includes('\\') || value.includes('\0')
}

function assertSafeExportName(value: string, label: string): void {
  if (hasPathSeparator(value)) {
    throw new BracketExportError(
      'INVALID_EXPORT_NAME',
      `${label} contains a path separator (${JSON.stringify(value)}); refusing to build an exported path from it`,
    )
  }
}

/** `String()` comparison reproduces legacy's loose `nomor_undian == cell` match. */
function sameDrawNumber(cellValue: unknown, nomorUndian: number | string): boolean {
  return String(cellValue) === String(nomorUndian)
}

async function assertReadableFile(path: string): Promise<void> {
  await access(path, constants.R_OK)
}

/**
 * Build the exported workbook in memory: fills `D_<n>` and deletes every other
 * sheet, exactly like legacy. Async because ExcelJS reads the 1.9 MB template
 * from disk (never bundled — `templates/` is the single source of truth).
 */
export async function buildBracketWorkbook(
  input: BracketWorkbookInput,
  options: BuildBracketWorkbookOptions = {},
): Promise<ExcelJS.Workbook> {
  const jumlahPeserta = input.pesertaUndian.length
  const templatesDir = options.templatesDir ?? config.paths.templates
  const templatePath = join(templatesDir, BRACKET_TEMPLATE_FILE)

  const workbook = new ExcelJS.Workbook()
  if (jumlahPeserta < BRACKET_MIN_PESERTA || jumlahPeserta > BRACKET_MAX_PESERTA) {
    throw new BracketExportError(
      'NO_BRACKET_SHEET',
      `No bracket sheet for ${jumlahPeserta} peserta: ${BRACKET_TEMPLATE_FILE} has D_${BRACKET_MIN_PESERTA}..D_${BRACKET_MAX_PESERTA} only`,
    )
  }

  await assertReadableFile(templatePath)
  await workbook.xlsx.readFile(templatePath)

  const nameSheet = `D_${jumlahPeserta}`
  const baganSheet = `B_${jumlahPeserta}`
  const sheet = workbook.getWorksheet(nameSheet)
  if (!sheet) {
    throw new BracketExportError(
      'NO_BRACKET_SHEET',
      `Template ${templatePath} has no sheet "${nameSheet}"`,
    )
  }

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber < FIRST_DATA_ROW) return

    const nomorUndian = row.getCell('A').value as number | string | null
    if (nomorUndian === null || nomorUndian === undefined) {
      throw new BracketExportError(
        'MISSING_PESERTA',
        `Sheet ${nameSheet} row ${rowNumber} has an empty draw number`,
      )
    }

    const peserta = input.pesertaUndian.find((p) => sameDrawNumber(nomorUndian, p.nomor_undian))
    if (!peserta) {
      // Legacy threw `TypeError: Cannot read property 'nama' of undefined` here.
      throw new BracketExportError(
        'MISSING_PESERTA',
        `No peserta with nomor_undian=${String(nomorUndian)} for sheet ${nameSheet} row ${rowNumber}`,
      )
    }

    row.getCell('B').value = peserta.nama
    row.getCell('C').value = peserta.kontingen
  })

  // Remove every sheet except D_<n>/B_<n>. Collect first: removeWorksheet()
  // mutates the collection legacy iterated while collecting (`:180-188`).
  const keep = new Set([nameSheet, baganSheet])
  const doomed: number[] = []
  workbook.eachSheet((worksheet) => {
    if (!keep.has(worksheet.name)) doomed.push(worksheet.id)
  })
  for (const sheetId of doomed) workbook.removeWorksheet(sheetId)

  return workbook
}

/**
 * Build + write the bracket workbook to `config.paths.exported`, using the
 * legacy file name. Returns the legacy relative path for the JSON response and
 * the absolute path for streaming `/file/download`.
 */
export async function writeBracketXlsx(
  input: BracketWorkbookInput,
  options: WriteBracketXlsxOptions = {},
): Promise<BracketXlsxResult> {
  assertSafeExportName(input.tournamentNama, 'tournamentNama')
  assertSafeExportName(input.kelasNama, 'kelasNama')

  const now = options.now ?? new Date()
  const filename = bracketXlsxFilename(input.tournamentNama, input.kelasNama, now)
  const relativePath = bracketXlsxRelativePath(input.tournamentNama, input.kelasNama, now)
  const exportedDir = options.exportedDir ?? config.paths.exported

  const workbook = await buildBracketWorkbook(input, {
    templatesDir: options.templatesDir,
  })

  await mkdir(exportedDir, { recursive: true })
  const absolutePath = join(exportedDir, filename)
  await workbook.xlsx.writeFile(absolutePath)

  return { filename, relativePath, absolutePath }
}
