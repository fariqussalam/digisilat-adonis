import { useState } from 'react'
import type { FormEvent } from 'react'
import { submitLegacyForm } from '../../lib/mutations'

/**
 * Port of `resources/views/tournament/create.edge`.
 *
 * The card/form markup and Bootstrap classes are the Edge ones verbatim. The
 * only behaviour change is the submit path: instead of the browser POSTing the
 * form directly, the shared `submitLegacyForm` helper fetches the CSRF token,
 * POSTs the same urlencoded fields to `POST /tournament/save` and lets the
 * handler's 302 reload `/tournament` (exactly what the Edge form did).
 */
export function TournamentCreate() {
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    // Snapshot the named inputs before the async token round-trip.
    const fields: Record<string, string> = {}
    new FormData(event.currentTarget).forEach((value, key) => {
      if (typeof value === 'string') fields[key] = value
    })

    setSubmitting(true)
    setError(null)
    try {
      await submitLegacyForm('/tournament/save', fields)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menyimpan turnamen.')
      setSubmitting(false)
    }
  }

  return (
    <div className="container-fluid p-0">
      <div className="row mb-2 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Tambah Turnamen Baru</h3>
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
              <form method="POST" action="/tournament/save" onSubmit={(event) => void handleSubmit(event)}>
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
                      defaultValue=""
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
                      defaultValue=""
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
                      defaultValue=""
                      placeholder="Waktu Pelaksanaan Turnamen"
                      required
                    />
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
