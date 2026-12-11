/**
 * "Undi" confirmation dialog, ported from the legacy `vex.dialog.open` draw
 * dialog (`legacy/public/js/digisilat-admin.js:243-289`).
 *
 * The legacy dialog had one `Draw` button and a slot-machine box that cycled
 * through the athlete names every 40 ms. It also had a documented quirk: the
 * callback ignored the dialog result, so closing by overlay/ESC still drew.
 * Here only the Draw action posts; closing does nothing.
 *
 * The `.undian-box*` / `.undian-nama` classes are kept because the admin CSS
 * (`public/css/digisilat-admin.css`) styles the box through them.
 */
import { useEffect, useMemo, useState } from 'react'

export interface UndianDrawDialogProps {
  open: boolean
  /** `pesilatNamaList` from the screen payload (legacy `data-peserta-undian`). */
  names: readonly string[]
  /** Set while the POST/refetch is in flight. */
  busy: boolean
  error: string | null
  onClose: () => void
  onDraw: () => void
}

/** 40 ms, exactly the legacy `setInterval` delay. */
const SLOT_MACHINE_MS = 40

export function UndianDrawDialog({
  open,
  names,
  busy,
  error,
  onClose,
  onDraw,
}: UndianDrawDialogProps) {
  const candidates = useMemo(() => names.filter((name) => name.length > 0), [names])
  const [index, setIndex] = useState(0)

  useEffect(() => {
    if (!open) return
    setIndex(0)
    if (candidates.length < 2) return

    const timer = window.setInterval(() => {
      setIndex((current) => {
        const next = Math.floor(Math.random() * candidates.length)
        return next === current ? (next + 1) % candidates.length : next
      })
    }, SLOT_MACHINE_MS)
    return () => window.clearInterval(timer)
  }, [open, candidates])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onClose])

  if (!open) return null

  const displayed = candidates[index] ?? 'Undi'

  return (
    <>
      <div className="modal fade show d-block" role="dialog" aria-modal="true" aria-label="Undi peserta">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content vex-undian-wrapper">
            <div className="modal-body">
              <div className="undian-box-wrapper text-center">
                <div className="undian-box text-center btn btn-success undian-nama">{displayed}</div>
              </div>
              {error ? (
                <div className="alert alert-danger mb-0" role="alert">
                  {error}
                </div>
              ) : null}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
                Tutup
              </button>
              <button type="button" className="btn btn-primary" onClick={onDraw} disabled={busy}>
                {busy ? 'Mengundi…' : 'Draw'}
              </button>
            </div>
          </div>
        </div>
      </div>
      <div className="modal-backdrop fade show" onClick={busy ? undefined : onClose} />
    </>
  )
}
