import { config } from '../config'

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
