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

export function nowStamp(date: Date = new Date()): string {
  // `sv-SE` renders ISO-like `YYYY-MM-DD HH:mm:ss`; normalise the separator.
  return formatter.format(date).replace('T', ' ')
}
