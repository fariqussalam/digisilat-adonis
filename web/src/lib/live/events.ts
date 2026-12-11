/**
 * Typed wrappers for the tanding C→S events (Appendix B of the live port spec).
 *
 * Every payload keeps the exact legacy shape — including `nilaiString` being
 * preserved as-is (number for plain points, `"1+3"`-style string for combos) and
 * `timer-command.stop` carrying **no** countdown for tanding.
 */
import type { NilaiWire, PertandinganId, Sudut, TimerCommandWire } from '@shared/live'
import type { UsePertandinganSocketResult } from './socket'

export type LiveEmit = UsePertandinganSocketResult['emit']

/** `{ pertandinganId }` — read request sent on connect (and after juri slot). */
export function emitGetDataPertandingan(
  emit: LiveEmit,
  pertandinganId: PertandinganId,
): void {
  emit('get-data-pertandingan', { pertandinganId })
}

/**
 * `input-skor` — `{ pertandinganId, nomorJuri, nilai:{sudut,ronde,indikator,nilai,nilaiString} }`.
 * No optimistic UI: the grid repaints from the server broadcast (legacy Q44).
 */
export function emitInputSkor(
  emit: LiveEmit,
  pertandinganId: PertandinganId,
  nomorJuri: string | number,
  nilai: NilaiWire,
): void {
  emit('input-skor', { pertandinganId, nomorJuri, nilai })
}

/**
 * `hapus-skor` — `{ pertandinganId, nomorJuri, ronde, sudut }`; the server
 * removes the **last** matching entry (Q6, no entry ids).
 */
export function emitHapusSkor(
  emit: LiveEmit,
  pertandinganId: PertandinganId,
  nomorJuri: string | number,
  ronde: number,
  sudut: Sudut,
): void {
  emit('hapus-skor', { pertandinganId, nomorJuri, ronde, sudut })
}

/** `kontrol-ronde` — `{ pertandinganId, ronde }`, clamped 1..3 server-side too. */
export function emitKontrolRonde(
  emit: LiveEmit,
  pertandinganId: PertandinganId,
  ronde: number,
): void {
  emit('kontrol-ronde', { pertandinganId, ronde })
}

/** `timer-command` — verbatim `{command, countdown?}` relay. */
export function emitTimerCommand(emit: LiveEmit, command: TimerCommandWire): void {
  emit('timer-command', command)
}

/**
 * `refresh-pertandingan` — a **bare match id**; the server fans `refresh` out
 * to every `<known type>-<id>` room. Only emitted when an old active id exists.
 */
export function emitRefreshPertandingan(emit: LiveEmit, aktifId: PertandinganId | null): void {
  if (aktifId === null || aktifId === undefined || aktifId === '') return
  emit('refresh-pertandingan', aktifId)
}
