/**
 * Legacy timestamp helpers.
 *
 * Every datetime in the database and in the frozen JSON payloads is the
 * 19-character local-time string `YYYY-MM-DD HH:mm:ss` in Asia/Jakarta
 * (audit 02 §9.9). `tanggal_pertandingan` is printed verbatim by the seni admin
 * screens and embedded in exports, so ISO-8601 would be a visible regression.
 */
import { config } from '../config'

const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: config.timezone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

/** Current time as `YYYY-MM-DD HH:mm:ss` in the app timezone. */
export function nowStamp(date: Date = new Date()): string {
  // `sv-SE` renders ISO-like `YYYY-MM-DD HH:mm:ss`; normalise the separator.
  return formatter.format(date).replace('T', ' ')
}

/** True for the exact legacy datetime wire format. */
export function isStamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
}
