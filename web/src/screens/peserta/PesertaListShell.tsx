import type { ReactNode } from 'react'

interface PesertaListShellProps {
  title: string
  cardHeader: ReactNode
  children: ReactNode
}

export function PesertaListShell({ title, cardHeader, children }: PesertaListShellProps) {
  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>{title}</h3>
        </div>
      </div>
      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-header">{cardHeader}</div>
            <div className="card-body">{children}</div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function PesertaListPending() {
  return <p className="mb-0">Memuat…</p>
}

interface PesertaListErrorProps {
  message: string | undefined
  onRetry: () => void
  isFetching: boolean
}

export function PesertaListError({ message, onRetry, isFetching }: PesertaListErrorProps) {
  return (
    <div className="alert alert-danger" role="alert">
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
        {message ? <div className="small mt-1">{message}</div> : null}
      </div>
    </div>
  )
}
