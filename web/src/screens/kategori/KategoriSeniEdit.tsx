import { useNavigate, useParams } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { KategoriResource, KategoriSeniJenis } from '@shared/kategori'
import { ApiError } from '../../api'
import { useCategoriesQuery, useCategoryQuery } from '../../features/categories/queries'
import { useUpdateCategoryMutation } from '../../features/categories/mutations'

/**
 * Port of `resources/views/kategori/edit_seni.edge`.
 *
 * Current values come from `GET /api/v2/screens/kategori-seni/form/:id`;
 * the form posts the same `id/nama/jenis` fields to
 * `POST /kategori-seni/update` and follows the handler's 302 to `/kategori`.
 */
export function KategoriSeniEdit() {
  const params = useParams({ strict: false })
  const id = typeof params.id === 'string' ? params.id : ''
  const query = useCategoryQuery('SENI', id)
  const categories = useCategoriesQuery()
  const tournamentId = useRef<number | null>(null)
  if (tournamentId.current === null && categories.data?.data.tournament) tournamentId.current = categories.data.data.tournament.id

  if (!id) {
    return <EditShell>{renderMessage('Kategori seni tidak ditemukan.', true)}</EditShell>
  }

  if (query.isPending || categories.isPending) {
    return <EditShell>{renderMessage('Memuat…', false)}</EditShell>
  }

  if (query.isError || categories.isError || tournamentId.current === null) {
    return (
      <EditShell>
        {renderError(
          query.error instanceof Error ? query.error.message : 'Gagal memuat kategori seni.',
          () => void query.refetch(),
          query.isFetching,
        )}
      </EditShell>
    )
  }

  return (
    <EditShell>
      <KategoriSeniEditForm kategori={query.data!.data.kategori} tournamentId={tournamentId.current} />
    </EditShell>
  )
}

/** Page heading block from `kategori/edit_seni.edge`. */
function EditShell({ children }: { children: ReactNode }) {
  return (
    <div className="container-fluid p-0">
      <div className="row mb-2 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Edit Kategori Seni</h3>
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
          <a href="/kategori" className="btn btn-sm btn-link p-0">
            Kembali ke daftar kategori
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
              <a href="/kategori">Kembali ke daftar kategori</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function KategoriSeniEditForm({ kategori, tournamentId }: { kategori: KategoriResource; tournamentId: number }) {
  const navigate = useNavigate()
  const update = useUpdateCategoryMutation()
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})

  const submitting = update.isPending

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    const form = new FormData(event.currentTarget)
    setError(null)
    setFieldErrors({})
    try {
      await update.mutateAsync({
        type: 'SENI',
        tournamentId,
        id: kategori.id,
        body: {
          type: 'SENI',
          nama: String(form.get('nama') ?? ''),
          jenis: String(form.get('jenis') ?? 'TUNGGAL') as KategoriSeniJenis,
        },
      })
      await navigate({ to: '/kategori' })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menyimpan kategori seni.')
      if (caught instanceof ApiError && caught.fields) setFieldErrors(caught.fields)
    }
  }

  return (
    <div className="card">
      <div className="card-body">
        {error ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-message">{error}</div>
          </div>
        ) : null}
        <form
          method="POST"
          action={`/api/categories/SENI/${kategori.id}`}
          onSubmit={(event) => void handleSubmit(event)}
        >
          <div className="row">
            <div className="mb-3 col-md-6">
              <label className="form-label" htmlFor="nama">
                Nama
              </label>
              <input
                type="text"
                className={fieldErrors.nama ? 'form-control is-invalid' : 'form-control'}
                id="nama"
                name="nama"
                defaultValue={kategori.nama}
                required
              />
              {fieldErrors.nama ? (
                <div className="invalid-feedback d-block">{fieldErrors.nama.join(' ')}</div>
              ) : null}
            </div>
            <div className="mb-3 col-md-6">
              <label className="form-label" htmlFor="jenis">
                Jenis
              </label>
              <select
                className={fieldErrors.jenis ? 'form-control is-invalid' : 'form-control'}
                id="jenis"
                name="jenis"
                defaultValue={kategori.jenis ?? 'TUNGGAL'}
              >
                <option value="TUNGGAL">TUNGGAL</option>
                <option value="GANDA">GANDA</option>
                <option value="REGU">REGU</option>
              </select>
              {fieldErrors.jenis ? (
                <div className="invalid-feedback d-block">{fieldErrors.jenis.join(' ')}</div>
              ) : null}
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Menyimpan…' : 'Simpan'}
          </button>
        </form>
      </div>
    </div>
  )
}
