/**
 * Loading / error / retry block shared by the undian screens.
 *
 * Mirrors the wording used by the tournament list (`Gagal memuat data.` +
 * `Coba lagi`) so the admin pages fail the same way. The legacy pages never
 * handled a failed screen load (there was no JSON seam); this is the new,
 * explicit failure state.
 */
export interface UndianScreenStateProps {
  isPending: boolean
  isError: boolean
  errorMessage: string | undefined
  isFetching: boolean
  onRetry: () => void
}

export function UndianScreenState({
  isPending,
  isError,
  errorMessage,
  isFetching,
  onRetry,
}: UndianScreenStateProps) {
  if (isPending) {
    return <p className="mb-0">Memuat…</p>
  }

  if (isError) {
    return (
      <div className="alert alert-danger mb-0" role="alert">
        <div className="alert-message">
          Gagal memuat data.{' '}
          <button
            type="button"
            className="btn btn-sm btn-link p-0 align-baseline"
            onClick={onRetry}
            disabled={isFetching}
          >
            {isFetching ? 'Memuat…' : 'Coba lagi'}
          </button>
          {errorMessage ? <div className="small mt-1">{errorMessage}</div> : null}
        </div>
      </div>
    )
  }

  return null
}
