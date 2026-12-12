import { useNavigate } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { KategoriSeniJenis } from '@shared/kategori'
import { ApiError } from '../../api'
import { useCategoriesQuery } from '../../features/categories/queries'
import { useCreateCategoryMutation } from '../../features/categories/mutations'

/**
 * Port of `resources/views/kategori/create_seni.edge`.
 *
 * Same card/form markup and Indonesian copy. The submit path calls
 * `POST /api/categories` with `type: 'SENI'`; the mutation invalidates the
 * category list and the screen navigates back to `/kategori`.
 */
export function KategoriSeniCreate() {
  const navigate = useNavigate()
  const create = useCreateCategoryMutation()
  const categories = useCategoriesQuery()
  const tournamentId = useRef<number | null>(null)
  if (tournamentId.current === null && categories.data?.data.tournament) tournamentId.current = categories.data.data.tournament.id
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})

  const submitting = create.isPending

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting || tournamentId.current === null) return

    const form = new FormData(event.currentTarget)
    setError(null)
    setFieldErrors({})
    try {
      await create.mutateAsync({
        tournamentId: tournamentId.current,
        body: { type: 'SENI',
        nama: String(form.get('nama') ?? ''),
        jenis: String(form.get('jenis') ?? 'TUNGGAL') as KategoriSeniJenis },
      })
      await navigate({ to: '/kategori' })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menyimpan kategori seni.')
      if (caught instanceof ApiError && caught.fields) setFieldErrors(caught.fields)
    }
  }

  return (
    <div className="container-fluid p-0">
      <div className="row mb-2 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Tambah Kategori Seni</h3>
        </div>
      </div>
      <div className="row">
        <div className="col-md-12">
          <div className="card">
            <div className="card-body">
              {error ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-message">{error}</div>
                </div>
              ) : null}
              <form method="POST" action="/api/categories" onSubmit={(event) => void handleSubmit(event)}>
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
                      defaultValue=""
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
                      defaultValue="TUNGGAL"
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
                <button type="submit" className="btn btn-primary" disabled={submitting || tournamentId.current === null}>
                  {submitting ? 'Menyimpan…' : 'Simpan'}
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
