import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ApiError } from '../../api'
import { postLegacyJson, type LegacyValue } from '../../lib/mutations'

/**
 * Shared pieces of the jadwal/rekap screens: the legacy one-shot POST helper,
 * the in-content loading/error/notice states and the vex-dialog replacement.
 *
 * Nothing here talks to the server directly except `useLegacyAction`, which
 * posts the same urlencoded fields the legacy jQuery `$.ajax` calls sent
 * (`id`, `nomor_gelanggang`, `status`, …) through the shared CSRF helper and
 * reloads the page on success — the legacy `.done(window.location.reload())`
 * behaviour, so the next render refetches the screen payload.
 */

/** First value of a query-string parameter, or `null`. */
export function queryValue(name: string): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get(name)
}

/** Legacy `{{ value ? value : "-" }}` for the schedule cells. */
export function orDash(value: string | number | null | undefined): string {
  return value === null || value === undefined || value === '' ? '-' : String(value)
}

/** `Memuat…` line used while the screen payload is in flight. */
export function ScreenLoading() {
  return <p className="mb-0">Memuat…</p>
}

/** The `Belum ada turnamen aktif` notice (the Edge handler redirected). */
export function NoTournamentNotice({ message }: { message?: string }) {
  return (
    <div className="alert alert-warning" role="alert">
      <div className="alert-message">
        {message ?? 'Belum ada turnamen aktif. Aktifkan turnamen terlebih dahulu.'}{' '}
        <a href="/tournament">Kembali ke daftar turnamen</a>.
      </div>
    </div>
  )
}

interface ScreenErrorProps {
  message: string
  onRetry: () => void
  retrying: boolean
}

/** Error card with the retry action used by every screen in this area. */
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

/** Compact inline action error (start/stop/assign failures). */
export function ActionError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div className="alert alert-danger py-2" role="alert">
      {message}
    </div>
  )
}

export interface LegacyAction {
  busy: boolean
  error: string | null
  /** Resolves `true` when the POST succeeded (the page then reloads). */
  run: (url: string, fields: Record<string, LegacyValue>) => Promise<boolean>
  clearError: () => void
}

/**
 * POST one legacy action and reload on success. The server answers a 302 to
 * the jadwal page; `postLegacyJson` follows it, so the only observable outcome
 * here is "reload with fresh data" or an error message.
 */
export function useLegacyAction(): LegacyAction {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (url: string, fields: Record<string, LegacyValue>) => {
    setBusy(true)
    setError(null)
    try {
      await postLegacyJson(url, fields)
      // The handler answered a 302 back to the jadwal page; reload it like the
      // legacy `.done(window.location.reload())` did.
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

interface LegacyDialogProps {
  title: string
  children: ReactNode
  busy: boolean
  error: string | null
  onCancel: () => void
  onSubmit: (values: Record<string, string>) => void
}

/**
 * Bootstrap modal replacing `vex.dialog.open`. The legacy dialogs used the
 * default vex buttons (`OK`/`Cancel`) and a small custom field wrapper; the
 * markup below keeps the form field names and labels, which are the contract
 * with the handlers.
 */
export function LegacyDialog({
  title,
  children,
  busy,
  error,
  onCancel,
  onSubmit,
}: LegacyDialogProps) {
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
    <>
      <div className="modal-backdrop fade show" />
      <div
        className="modal fade show d-block"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onCancel()
        }}
      >
        <div className="modal-dialog modal-dialog-centered" role="document">
          <div className="modal-content">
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
          </div>
        </div>
      </div>
    </>
  )
}

/** Is this error the loader's "no active tournament" 404? */
export function isNoTournamentError(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 404
}
