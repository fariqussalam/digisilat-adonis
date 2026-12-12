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
 * The current row comes from `GET /api/tournaments/:id`. Submission is one
 * multipart `PATCH` to the same resource: text fields always, a logo file only
 * when the operator chose a replacement. Absence of a logo field means "keep",
 * so the old hidden `url_logo_n` keep-inputs are gone; the API's `remove_logo_n`
 * intent exists but the legacy screen had no remove control, so this UI keeps
 * the original keep/replace behaviour.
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
  const [replacing, setReplacing] = useState<{ logo_1: boolean; logo_2: boolean }>({
    logo_1: false,
    logo_2: false,
  })
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})

  const submitting = update.isPending

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    // Build the explicit multipart intent: text always, a logo part only when
    // the operator picked a replacement (no part = keep the current file).
    const source = new FormData(event.currentTarget)
    const form = new FormData()
    for (const field of ['nama', 'tempat', 'waktu'] as const) {
      const value = source.get(field)
      if (typeof value === 'string') form.set(field, value)
    }
    for (const field of ['logo_1', 'logo_2'] as const) {
      const file = source.get(field)
      if (file instanceof File && file.size > 0) form.set(field, file)
    }

    setError(null)
    setFieldErrors({})
    try {
      await update.mutateAsync({ id: tournament.id, form })
      await navigate({ to: '/tournament' })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menyimpan turnamen.')
      if (caught instanceof ApiError && caught.fields) setFieldErrors(caught.fields)
    }
  }

  return (
    <form
      method="POST"
      encType="multipart/form-data"
      action={`/api/tournaments/${tournament.id}`}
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
      <div className="card">
        <div className="card-body">
          <div className="row">
            <LogoField
              name="logo_1"
              label="Logo 1"
              url={tournament.logo_1}
              replacing={replacing.logo_1}
              error={fieldErrors.logo_1}
              onChange={() => setReplacing((state) => ({ ...state, logo_1: true }))}
            />
            <LogoField
              name="logo_2"
              label="Logo 2"
              url={tournament.logo_2}
              replacing={replacing.logo_2}
              error={fieldErrors.logo_2}
              onChange={() => setReplacing((state) => ({ ...state, logo_2: true }))}
            />
          </div>
        </div>
      </div>
      <button type="submit" className="btn btn-primary" disabled={submitting}>
        {submitting ? 'Menyimpan…' : 'Simpan'}
      </button>
    </form>
  )
}

interface LogoFieldProps {
  name: 'logo_1' | 'logo_2'
  label: string
  url: string | null
  replacing: boolean
  error: string[] | undefined
  onChange: () => void
}

/**
 * One logo block. Existing logo → thumbnail + "X Ganti"; after "Ganti" (or when
 * there is no logo) → file input. No hidden keep-input: the API treats an
 * absent file part as "keep".
 */
function LogoField({ name, label, url, replacing, error, onChange }: LogoFieldProps) {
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
        </>
      ) : (
        <>
          <label className="form-label">{label}</label>
          <input
            type="file"
            className={error ? 'form-control is-invalid' : 'form-control'}
            name={name}
            accept="image/*"
          />
          {error ? <div className="invalid-feedback d-block">{error.join(' ')}</div> : null}
        </>
      )}
    </div>
  )
}
