import { useNavigate, useParams } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { TournamentDetail } from '@shared/tournament'
import { ApiError } from '../../api'
import { useTournamentQuery } from '../../features/tournaments/queries'
import { useUpdateTournamentMutation } from '../../features/tournaments/mutations'
import { TournamentFields } from '../../features/tournaments/TournamentFields'

/**
 * Port of `resources/views/tournament/edit.edge`.
 *
 * The current row comes from `GET /api/tournaments/:id`; submission is a JSON
 * `PATCH` of the text fields. Logo upload is frozen until the Rust FS
 * integration (docs/PLAN.md).
 *
 * On success the screen navigates back to the list, which refetches because the
 * mutation invalidated the list/detail queries — no document reload.
 */
export function TournamentEdit() {
  const params = useParams({ strict: false })
  const id = typeof params.id === 'string' ? params.id : ''
  const query = useTournamentQuery(id)

  if (!id) {
    return <EditShell>{renderMessage('Turnamen tidak ditemukan.', true)}</EditShell>
  }

  if (query.isPending) {
    return <EditShell>{renderMessage('Memuat…', false)}</EditShell>
  }

  if (query.isError) {
    return (
      <EditShell>
        {renderError(
          query.error instanceof Error ? query.error.message : 'Gagal memuat turnamen.',
          () => void query.refetch(),
          query.isFetching,
        )}
      </EditShell>
    )
  }

  return (
    <EditShell>
      <TournamentEditForm tournament={query.data.data.tournament} />
    </EditShell>
  )
}

/** Page heading + breadcrumb, exactly the Edge `tournament/edit.edge` block. */
function EditShell({ children }: { children: ReactNode }) {
  return (
    <div className="container-fluid p-0">
      <div className="row mb-2 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          {/* Legacy heading is "Tambah" on the edit page too — kept verbatim. */}
          <h3>Tambah Turnamen Baru</h3>
        </div>
        <div className="col-auto ml-auto text-right mt-n1">
          <nav aria-label="breadcrumb">
            <ol className="breadcrumb bg-transparent p-0 mt-1 mb-0">
              <li className="breadcrumb-item">
                <a href="#">DigiSilat</a>
              </li>
              <li className="breadcrumb-item active" aria-current="page">
                Edit Turnamen
              </li>
            </ol>
          </nav>
        </div>
      </div>
      <div className="row">
        <div className="col-md-12">{children}</div>
      </div>
    </div>
  )
}

function renderMessage(message: string, withLink: boolean) {
  return (
    <div className="card">
      <div className="card-body">
        <p className={withLink ? 'mb-1' : 'mb-0'}>{message}</p>
        {withLink ? (
          <a href="/tournament" className="btn btn-sm btn-link p-0">
            Kembali ke daftar turnamen
          </a>
        ) : null}
      </div>
    </div>
  )
}

function renderError(message: string, retry: () => void, retrying: boolean) {
  return (
    <div className="card">
      <div className="card-body">
        <div className="alert alert-danger mb-0" role="alert">
          <div className="alert-message">
            {message}{' '}
            <button
              type="button"
              className="btn btn-sm btn-link p-0 align-baseline"
              onClick={retry}
              disabled={retrying}
            >
              {retrying ? 'Memuat…' : 'Coba lagi'}
            </button>
            <div className="small mt-1">
              <a href="/tournament">Kembali ke daftar turnamen</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function TournamentEditForm({ tournament }: { tournament: TournamentDetail }) {
  const navigate = useNavigate()
  const update = useUpdateTournamentMutation()
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})

  const submitting = update.isPending

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    const source = new FormData(event.currentTarget)
    const text = (field: string) => String(source.get(field) ?? '')
    const body = { nama: text('nama'), tempat: text('tempat'), waktu: text('waktu') }

    setError(null)
    setFieldErrors({})
    try {
      await update.mutateAsync({ id: tournament.id, body })
      await navigate({ to: '/tournament' })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menyimpan turnamen.')
      if (caught instanceof ApiError && caught.fields) setFieldErrors(caught.fields)
    }
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
    >
      {error ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-message">{error}</div>
        </div>
      ) : null}
      <div className="card">
        <div className="card-body">
          <TournamentFields
            defaults={{
              nama: tournament.nama,
              tempat: tournament.tempat ?? '',
              waktu: tournament.waktu ?? '',
            }}
            fieldErrors={fieldErrors}
          />
        </div>
      </div>
      {/* Logo upload frozen until the Rust FS integration (docs/PLAN.md). */}
      <button type="submit" className="btn btn-primary" disabled={submitting}>
        {submitting ? 'Menyimpan…' : 'Simpan'}
      </button>
    </form>
  )
}
