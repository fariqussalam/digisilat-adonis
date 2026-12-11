import { useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  tournamentEditResponseSchema,
  tournamentEditScreenPath,
  type TournamentEditRow,
} from '@shared/tournament'
import { fetchScreen } from '../../api'
import { submitMultipartForm } from '../../lib/mutations'

/**
 * Port of `resources/views/tournament/edit.edge`.
 *
 * The current row comes from `GET /api/v2/screens/tournament/form/:id`
 * instead of the server-rendered view locals. The form keeps the Edge markup
 * (including the legacy "Tambah Turnamen Baru" heading bug) and the logo
 * replace/remove behaviour: an existing logo renders as an image plus a hidden
 * `url_logo_n` keep-input, and "X Ganti" swaps in the file input exactly like
 * the jQuery handler did. Submission is `submitMultipartForm` → the same
 * `POST /tournament/update` handler, which redirects to `/tournament`.
 */
export function TournamentEdit() {
  const params = useParams({ strict: false })
  const id = typeof params.id === 'string' ? params.id : ''
  const query = useTournamentEditQuery(id)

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

/** The edit payload query (`id` is a legacy integer id). */
function useTournamentEditQuery(id: string) {
  return useQuery({
    queryKey: ['tournament-edit', id],
    queryFn: ({ signal }) =>
      fetchScreen(tournamentEditScreenPath(id), tournamentEditResponseSchema, { signal }),
    enabled: id !== '',
  })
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

function TournamentEditForm({ tournament }: { tournament: TournamentEditRow }) {
  const [replacing, setReplacing] = useState<{ logo_1: boolean; logo_2: boolean }>({
    logo_1: false,
    logo_2: false,
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    // Snapshot every named field (text, hidden keep-logo input or file input)
    // before the async CSRF round-trip. The helper appends `_csrf`.
    const fields: Record<string, string | File> = {}
    new FormData(event.currentTarget).forEach((value, key) => {
      fields[key] = value
    })

    setSubmitting(true)
    setError(null)
    try {
      await submitMultipartForm('/tournament/update', fields)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menyimpan turnamen.')
      setSubmitting(false)
    }
  }

  return (
    <form
      method="POST"
      encType="multipart/form-data"
      action="/tournament/update"
      onSubmit={(event) => void handleSubmit(event)}
    >
      {error ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-message">{error}</div>
        </div>
      ) : null}
      <div className="card">
        <div className="card-body">
          <input type="hidden" name="id" value={tournament.id} />
          <div className="row">
            <div className="mb-3 col-md-6">
              <label className="form-label" htmlFor="nama">
                Nama
              </label>
              <input
                type="text"
                className="form-control"
                id="nama"
                name="nama"
                defaultValue={tournament.nama}
                placeholder="Nama Turnamen"
                required
              />
            </div>
            <div className="mb-3 col-md-6">
              <label className="form-label" htmlFor="tempat">
                Tempat
              </label>
              <input
                type="text"
                className="form-control"
                id="tempat"
                name="tempat"
                defaultValue={tournament.tempat ?? ''}
                placeholder="Tempat Pelaksanaan Turnamen"
                required
              />
            </div>
          </div>
          <div className="row">
            <div className="mb-3 col-md-6">
              <label className="form-label" htmlFor="waktu">
                Waktu
              </label>
              <input
                type="text"
                className="form-control"
                id="waktu"
                name="waktu"
                defaultValue={tournament.waktu ?? ''}
                placeholder="Waktu Pelaksanaan Turnamen"
                required
              />
            </div>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-body">
          <div className="row">
            <LogoField
              name="logo_1"
              label="Logo 1"
              url={tournament.logo_1}
              replacing={replacing.logo_1}
              onChange={() => setReplacing((state) => ({ ...state, logo_1: true }))}
            />
            <LogoField
              name="logo_2"
              label="Logo 2"
              url={tournament.logo_2}
              replacing={replacing.logo_2}
              onChange={() => setReplacing((state) => ({ ...state, logo_2: true }))}
            />
          </div>
        </div>
      </div>
      <button type="submit" className="btn btn-primary" disabled={submitting}>
        Simpan
      </button>
    </form>
  )
}

interface LogoFieldProps {
  /** Field/base name: legacy `logo_1` / `logo_2` (keep input is `url_<name>`). */
  name: 'logo_1' | 'logo_2'
  label: string
  url: string | null
  replacing: boolean
  onChange: () => void
}

/**
 * One logo block. Mirrors the Edge branch:
 * - existing logo → thumbnail + "X Ganti" + hidden `url_logo_n` keep-input,
 * - no logo (or "Ganti" clicked) → plain file input `logo_n`.
 */
function LogoField({ name, label, url, replacing, onChange }: LogoFieldProps) {
  return (
    <div className="mb-3 col-md-6" style={{ width: '30%' }}>
      {url !== null && !replacing ? (
        <>
          <label className="form-label">{label}</label>
          <img src={url} className="img-thumbnail pe-2" alt={label} />
          <button
            type="button"
            className="btn btn-primary js-tournament-change-image btn-sm mt-1"
            data-name={name}
            data-label={label}
            onClick={onChange}
          >
            {' X Ganti'}
          </button>
          <input type="hidden" name={`url_${name}`} value={url} />
        </>
      ) : (
        <>
          <label className="form-label">{label}</label>
          <input type="file" className="form-control" name={name} />
        </>
      )}
    </div>
  )
}
