import type { PerMatchPeserta, TandingPayloadWire, TandingScheduleRow } from '@shared/live'

export function pesertaNama(peserta: PerMatchPeserta | undefined): string {
  if (!peserta) return 'BYE'
  if ('isBye' in peserta) return 'BYE'
  return peserta.nama
}

export function pesertaKontingen(peserta: PerMatchPeserta | undefined): string {
  if (!peserta || 'isBye' in peserta) return '-'
  return peserta.kontingen?.nama ?? '-'
}

export function pesertaLabel(peserta: PerMatchPeserta | undefined): string {
  if (!peserta || 'isBye' in peserta) return 'BYE'
  return `${peserta.nama} (${peserta.kontingen?.nama ?? '-'})`
}

export function kelasNama(row: { kelas: { nama: string } | null }): string {
  return row.kelas?.nama ?? '-'
}

export function winnerSide(payload: TandingPayloadWire | null): 'MERAH' | 'BIRU' | null {
  if (!payload) return null
  return payload.pemenang === 'MERAH' || payload.pemenang === 'BIRU' ? payload.pemenang : null
}

export function winnerPeserta(payload: TandingPayloadWire | null): PerMatchPeserta | null {
  const side = winnerSide(payload)
  if (!payload || !side) return null
  return side === 'MERAH' ? payload.merah : payload.biru
}

export function isActionable(row: TandingScheduleRow): boolean {
  return row.status.name === 'BELUM_DIMULAI' || row.status.name === 'BERJALAN'
}
