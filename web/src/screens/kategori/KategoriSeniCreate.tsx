import { useState } from 'react'
import type { FormEvent } from 'react'
import { submitLegacyForm } from '../../lib/mutations'

/**
 * Port of `resources/views/kategori/create_seni.edge`.
 *
 * Same card/form markup and Indonesian copy. `submitLegacyForm` posts the same
 * urlencoded fields (plus `_csrf`) to `POST /kategori-seni/save`; the handler
 * redirects to `/kategori`, which the SPA serves.
 */
export function KategoriSeniCreate() {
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
      await submitLegacyForm('/kategori-seni/save', fields)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menyimpan kategori seni.')
      setSubmitting(false)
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
              <form method="POST" action="/kategori-seni/save" onSubmit={(event) => void handleSubmit(event)}>
                <div className="row">
                  <div className="mb-3 col-md-6">
                    <label className="form-label" htmlFor="nama">
                      Nama
                    </label>
                    <input type="text" className="form-control" id="nama" name="nama" defaultValue="" required />
                  </div>
                  <div className="mb-3 col-md-6">
                    <label className="form-label" htmlFor="jenis">
                      Jenis
                    </label>
                    <select className="form-control" id="jenis" name="jenis" defaultValue="TUNGGAL">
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
        </div>
      </div>
    </div>
  )
}
