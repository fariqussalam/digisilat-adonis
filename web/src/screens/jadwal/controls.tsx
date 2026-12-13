import Modal from 'react-bootstrap/Modal'
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'

export function queryValue(name: string): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get(name)
}

export function orDash(value: string | number | null | undefined): string {
  return value === null || value === undefined || value === '' ? '-' : String(value)
}

export function ScreenLoading() {
  return <p className="mb-0">Memuat…</p>
}

interface ScreenErrorProps {
  message: string
  onRetry: () => void
  retrying: boolean
}

export function ScreenError({ message, onRetry, retrying }: ScreenErrorProps) {
  return (
    <div className="alert alert-danger" role="alert">
      <div className="alert-message">
        Gagal memuat data.{' '}
        <button
          type="button"
          className="btn btn-sm btn-link p-0 align-baseline"
          onClick={onRetry}
          disabled={retrying}
        >
          {retrying ? 'Memuat…' : 'Coba lagi'}
        </button>
        {message ? <div className="small mt-1">{message}</div> : null}
      </div>
    </div>
  )
}

export function ActionError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div className="alert alert-danger py-2" role="alert">
      {message}
    </div>
  )
}

interface ScheduleAction {
  busy: boolean
  error: string | null
  run: (send: () => Promise<unknown>) => Promise<boolean>
  clearError: () => void
}

export function useScheduleAction(): ScheduleAction {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (send: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await send()
      window.location.reload()
      return true
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Permintaan gagal.')
      setBusy(false)
      return false
    }
  }

  return { busy, error, run, clearError: () => setError(null) }
}

interface ScheduleDialogProps {
  title: string
  children: ReactNode
  busy: boolean
  error: string | null
  onCancel: () => void
  onSubmit: (values: Record<string, string>) => void
}

export function ScheduleDialog({
  title,
  children,
  busy,
  error,
  onCancel,
  onSubmit,
}: ScheduleDialogProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values: Record<string, string> = {}
    const data = new FormData(event.currentTarget)
    data.forEach((value, key) => {
      values[key] = String(value)
    })
    onSubmit(values)
  }

  return (
    <Modal show animation={false} centered aria-label={title} onHide={onCancel}>
      <form onSubmit={handleSubmit}>
        <div className="modal-header">
          <h5 className="modal-title">{title}</h5>
          <button type="button" className="close" aria-label="Tutup" onClick={onCancel}>
            <span aria-hidden="true">&times;</span>
          </button>
        </div>
        <div className="modal-body">
          {error ? (
            <div className="alert alert-danger py-2" role="alert">
              {error}
            </div>
          ) : null}
          {children}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan…' : 'OK'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
