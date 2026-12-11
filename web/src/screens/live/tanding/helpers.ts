/**
 * Small presentation helpers for the tanding screens.
 *
 * The legacy renderers crashed on `null` / `{isBye:true}` participants
 * (`tanding-admin.js:75-78`, `tanding-display.js:29-33`); the spec flags this as
 * a deliberate **fix** (Q3), so every screen renders `BYE` or `-` instead.
 */
import type { PerMatchPeserta, TandingPayloadWire, TandingScheduleRow } from '@shared/live'

/** Participant name, or `BYE` for the bye sentinel / missing participant. */
export function pesertaNama(peserta: PerMatchPeserta | undefined): string {
  if (!peserta) return 'BYE'
  if ('isBye' in peserta) return 'BYE'
  return peserta.nama
}

/** Kontingen name, or `-` when the snapshot is missing it. */
export function pesertaKontingen(peserta: PerMatchPeserta | undefined): string {
  if (!peserta || 'isBye' in peserta) return '-'
  return peserta.kontingen?.nama ?? '-'
}

/** "Nama (Kontingen)" like `admin.edge:37-48`, or `BYE`. */
export function pesertaLabel(peserta: PerMatchPeserta | undefined): string {
  if (!peserta || 'isBye' in peserta) return 'BYE'
  return `${peserta.nama} (${peserta.kontingen?.nama ?? '-'})`
}

/** Kelas name of a schedule row / payload. */
export function kelasNama(row: { kelas: { nama: string } | null }): string {
  return row.kelas?.nama ?? '-'
}

/** `pemenang` from the legacy sentinel to the two real winners (Q1 fix). */
export function winnerSide(payload: TandingPayloadWire | null): 'MERAH' | 'BIRU' | null {
  if (!payload) return null
  return payload.pemenang === 'MERAH' || payload.pemenang === 'BIRU' ? payload.pemenang : null
}

/** The winner participant (guarded against byes/null). */
export function winnerPeserta(payload: TandingPayloadWire | null): PerMatchPeserta | null {
  const side = winnerSide(payload)
  if (!payload || !side) return null
  return side === 'MERAH' ? payload.merah : payload.biru
}

/** True when the row has an action (Mulai / Hentikan) button. */
export function isActionable(row: TandingScheduleRow): boolean {
  return row.status.name === 'BELUM_DIMULAI' || row.status.name === 'BERJALAN'
}
