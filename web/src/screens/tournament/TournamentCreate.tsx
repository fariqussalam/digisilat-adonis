import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { CreateTournamentBody } from '@shared/tournament'
import { ApiError } from '../../api'
import { useCreateTournamentMutation } from '../../features/tournaments/mutations'
import { TournamentFields } from '../../features/tournaments/TournamentFields'

/**
 * Port of `resources/views/tournament/create.edge`.
 *
 * The card/form markup and Bootstrap classes are the Edge ones verbatim. The
 * submit path now calls `POST /api/tournaments` through a Query mutation: the
 * server validates, returns the created row and the screen navigates back to the
 * list, which refetches because the mutation invalidated the list query. Input
 * values stay in the DOM when validation fails, so nothing typed is lost.
 */
export function TournamentCreate() {
  const navigate = useNavigate()
  const create = useCreateTournamentMutation()
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})

  const submitting = create.isPending

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    const form = new FormData(event.currentTarget)
    const body: CreateTournamentBody = {
      nama: String(form.get('nama') ?? ''),
      tempat: String(form.get('tempat') ?? ''),
      waktu: String(form.get('waktu') ?? ''),
    }

    setError(null)
    setFieldErrors({})
    try {
      await create.mutateAsync(body)
      await navigate({ to: '/tournament' })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gagal menyimpan turnamen.')
      if (caught instanceof ApiError && caught.fields) setFieldErrors(caught.fields)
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
              <form method="POST" action="/api/tournaments" onSubmit={(event) => void handleSubmit(event)}>
                <TournamentFields
                  defaults={{ nama: '', tempat: '', waktu: '' }}
                  fieldErrors={fieldErrors}
                />
                <button type="submit" className="btn btn-primary" disabled={submitting}>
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
