import type { LiveClientError } from '../../../lib/live'

interface LiveErrorAlertProps {
  error: LiveClientError | null
  onDismiss: () => void
  className?: string
}

export function LiveErrorAlert({ error, onDismiss, className }: LiveErrorAlertProps) {
  if (error === null) return null
  return (
    <div
      className={`alert alert-danger alert-dismissible${className ? ` ${className}` : ''}`}
      role="alert"
      style={{ padding: '6px 30px 6px 10px', marginBottom: 10 }}
    >
      <button type="button" className="close" aria-label="Tutup" onClick={onDismiss}>
        <span aria-hidden="true">×</span>
      </button>
      <span className="small">
        <b>Realtime ({error.code}):</b> {error.message}
      </span>
    </div>
  )
}
