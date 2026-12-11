import { useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  kategoriSeniEditResponseSchema,
  kategoriSeniEditScreenPath,
  type KategoriSeniEditRow,
} from '@shared/kategori'
import { fetchScreen } from '../../api'
import { submitLegacyForm } from '../../lib/mutations'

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
  const query = useKategoriSeniEditQuery(id)

  if (!id) {
    return <EditShell>{renderMessage('Kategori seni tidak ditemukan.', true)}</EditShell>
  }

  if (query.isPending) {
    return <EditShell>{renderMessage('Memuat…', false)}</EditShell>
  }

  if (query.isError) {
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
      <KategoriSeniEditForm kategori={query.data.data.kategori} />
    </EditShell>
  )
}

function useKategoriSeniEditQuery(id: string) {
  return useQuery({
    queryKey: ['kategori-seni-edit', id],
    queryFn: ({ signal }) =>
      fetchScreen(kategoriSeniEditScreenPath(id), kategoriSeniEditResponseSchema, { signal }),
    enabled: id !== '',
  })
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

function KategoriSeniEditForm({ kategori }: { kategori: KategoriSeniEditRow }) {
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    const fields: Record<string, string> = {}
    new FormData(event.currentTarget).forEach((value, key) => {
      if (typeof value === 'string') fields[key] = value
    })

    setSubmitting(true)
    setError(null)
    try {
      await submitLegacyForm('/kategori-seni/update', fields)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menyimpan kategori seni.')
      setSubmitting(false)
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
        <form method="POST" action="/kategori-seni/update" onSubmit={(event) => void handleSubmit(event)}>
          <input type="hidden" name="id" value={kategori.id} />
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
                defaultValue={kategori.nama}
                required
              />
            </div>
            <div className="mb-3 col-md-6">
              <label className="form-label" htmlFor="jenis">
                Jenis
              </label>
              <select className="form-control" id="jenis" name="jenis" defaultValue={kategori.jenis}>
                <option value="TUNGGAL">TUNGGAL</option>
                <option value="GANDA">GANDA</option>
                <option value="REGU">REGU</option>
              </select>
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            Simpan
          </button>
        </form>
      </div>
    </div>
  )
}
