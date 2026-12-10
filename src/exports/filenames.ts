/**
 * Legacy export file-name builders.
 *
 * File names are part of the frozen public contract (docs/audit/01-http-routes.md
 * §13 "Generated filenames", docs/audit/07-assets-io-ops.md §4.5). The helpers
 * below are the single place that encodes them so controllers cannot drift.
 *
 * Two different timestamp formats exist in legacy and they are NOT
 * interchangeable:
 *
 *  - the XLSX bracket export uses a *local-time* `YYYYMMDDHHmmss` string
 *    (`dayjs().format('YYYYMMDDHHmmss')`, `UndianController.js:190`), e.g.
 *    `exported/Bagan-Pra Porda 2021-A Putra-20210525210910.xlsx`;
 *  - the DOCX prints use `new Date().getTime()` (epoch milliseconds,
 *    `JadwalTandingController.js:229,276`), e.g. `jadwal-tanding-1622012345678.docx`.
 *
 * `TZ=Asia/Jakarta` is set by the app/harness, but we format with an explicit
 * IANA zone so output does not depend on the process TZ (tests run with
 * `process.env.TZ` set by `tests/setup.ts`, CI may not).
 */
import { config } from '../config'

/** Legacy hard-codes the `exported/` prefix in the JSON response (relative to CWD). */
export const LEGACY_EXPORTED_DIR_NAME = 'exported'

const TIMESTAMP_PART_TYPES = [
  'year',
  'month',
  'day',
  'hour',
  'minute',
  'second',
] as const

/**
 * `YYYYMMDDHHmmss` in `Asia/Jakarta` (legacy `dayjs().format`, `UndianController.js:190`).
 *
 * Uses `Intl.formatToParts` instead of `toISOString` so the result is local
 * (UTC+7) and DST-free, exactly like legacy on the server's clock.
 */
export function formatLegacyExportTimestamp(
  date: Date = new Date(),
  timeZone: string = config.timezone,
): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)

  let result = ''
  for (const type of TIMESTAMP_PART_TYPES) {
    const part = parts.find((p) => p.type === type)
    if (!part) throw new Error(`Could not format timestamp part "${type}" in ${timeZone}`)
    result += part.value
  }
  return result
}

/** `Bagan-<tournament.nama>-<kelas.nama>-<YYYYMMDDHHmmss>.xlsx` (basename only). */
export function bracketXlsxFilename(
  tournamentNama: string,
  kelasNama: string,
  date: Date = new Date(),
): string {
  return `Bagan-${tournamentNama}-${kelasNama}-${formatLegacyExportTimestamp(date)}.xlsx`
}

/**
 * The exact string legacy returned as JSON `filename` and that the browser then
 * passed to `GET /file/download?filename=…`
 * (`UndianController.js:192`, `digisilat-admin.js:780-808`).
 */
export function legacyExportedRelativePath(filename: string): string {
  return `${LEGACY_EXPORTED_DIR_NAME}/${filename}`
}

/**
 * `exported/Bagan-<tournament.nama>-<kelas.nama>-<YYYYMMDDHHmmss>.xlsx`.
 * This is the value the P3 XLSX handler must put in `{ filename }` and pass to
 * the download endpoint; do not re-implement the formatting there.
 */
export function bracketXlsxRelativePath(
  tournamentNama: string,
  kelasNama: string,
  date: Date = new Date(),
): string {
  return legacyExportedRelativePath(bracketXlsxFilename(tournamentNama, kelasNama, date))
}

/** `jadwal-tanding-<epochMs>.docx` (`JadwalTandingController.js:229`). */
export function jadwalTandingAllFilename(nowMs: number = Date.now()): string {
  return `jadwal-tanding-${nowMs}.docx`
}

/**
 * `jadwal-tanding-gelanggang -<nomor_gelanggang>-<epochMs>.docx`
 * (`JadwalTandingController.js:276`). The space before the hyphen is a legacy
 * quirk and is preserved: the name is sent unquoted in `Content-disposition`
 * and browsers may truncate it, but the literal name is the contract.
 */
export function jadwalTandingGelanggangFilename(
  nomorGelanggang: string | number,
  nowMs: number = Date.now(),
): string {
  return `jadwal-tanding-gelanggang -${nomorGelanggang}-${nowMs}.docx`
}

/** `pool-<nomor_pool>.docx` (`JadwalSeniController.js:169`). */
export function jadwalSeniPoolFilename(nomorPool: string | number): string {
  return `pool-${nomorPool}.docx`
}

/** `jadwal-seni.docx` (`JadwalSeniController.js:214`). */
export function jadwalSeniAllPoolFilename(): string {
  return 'jadwal-seni.docx'
}
