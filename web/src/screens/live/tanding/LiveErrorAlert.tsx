/**
 * Inline realtime v2 error surface for the tanding screens.
 *
 * `useLiveMatch` collects token, socket, outbox-retry and ack failures into one
 * `error` value. v1 silently ignored emits (and had no acks at all), so a failed
 * score/timer command was invisible; v2 is the opposite — the ack is the only
 * success signal, so a rejected mutation must be shown instead of swallowed.
 *
 * The markup is a plain Bootstrap 3 dismissible alert (no new UI library and no
 * change to the surrounding legacy screen layout).
 */
import type { LiveClientError } from '../../../lib/live/v2'

export interface LiveErrorAlertProps {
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
