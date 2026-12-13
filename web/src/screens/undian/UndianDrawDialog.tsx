import Modal from 'react-bootstrap/Modal'
import { useEffect, useMemo, useState } from 'react'

interface UndianDrawDialogProps {
  open: boolean
  names: readonly string[]
  busy: boolean
  error: string | null
  onClose: () => void
  onDraw: () => void
}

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

  const displayed = candidates[index] ?? 'Undi'

  return (
    <Modal show={open} centered animation={false} aria-label="Undi peserta"
      onHide={busy ? undefined : onClose} keyboard={!busy} backdrop={busy ? 'static' : true}>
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
    </Modal>
  )
}
