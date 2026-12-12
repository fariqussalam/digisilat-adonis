import { useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate, useParams } from '@tanstack/react-router'
import type {
  PesertaEditRow,
  PesertaOption,
  PesertaType,
  PesertaWriteBody,
} from '@shared/peserta'
import { ApiError } from '../../api'
import {
  useCreatePesertaMutation,
  useUpdatePesertaMutation,
} from '../../features/participants/mutations'
import { usePesertaFormQuery, useTournamentRedirect } from './queries'

/**
 * `/peserta/create/:type` and `/peserta/edit/:type/:id` — port of
 * `resources/views/peserta/{create,edit}.edge`.
 *
 * The Edge views are one dynamic template each: the `type` path segment picks
 * the second select (`kelas` / `kategoriSeni` / `jabatan`) and the `@else`
 * branch means an unknown type renders the official form. The typed API takes
 * the same value in the URL (`POST/PATCH /api/participants/:type`), so an empty
 * select becomes `null` (never `''`/`0`) and a failed save keeps the input.
 */
export function PesertaForm() {
  const params = useParams({ strict: false }) as { type?: string; id?: string }
  const pathType = params.type ?? ''
  const editId = params.id ?? null
  const editing = editId !== null

  // Legacy `@if(type == 'tanding') … @else` → unknown types render official.
  const type: PesertaType = isPesertaType(pathType) ? pathType : 'official'
  const query = usePesertaFormQuery(type, editing ? editId : null)
  const payload = query.data?.data

  useTournamentRedirect(payload?.tournament)

  return (
    <div className="container-fluid p-0">
      <div className="row mb-2 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Formulir Peserta</h3>
        </div>
      </div>
      <div className="row">
        <div className="col-md-12">
          <div className="card">
            <div className="card-body">
              {query.isPending ? (
                <p className="mb-0">Memuat…</p>
              ) : query.isError ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-message">
                    Gagal memuat data.{' '}
                    <button
                      type="button"
                      className="btn btn-sm btn-link p-0 align-baseline"
                      onClick={() => void query.refetch()}
                      disabled={query.isFetching}
                    >
                      {query.isFetching ? 'Memuat…' : 'Coba lagi'}
                    </button>
                    {query.error instanceof Error ? (
                      <div className="small mt-1">{query.error.message}</div>
                    ) : null}
                  </div>
                </div>
              ) : payload?.tournament ? (
                <PesertaFormFields
                  key={`${type}:${editId ?? 'create'}:${payload.pesilat?.id ?? ''}`}
                  type={type}
                  tournamentId={payload.tournament.id}
                  editId={editId}
                  options={{
                    kontingenList: payload.kontingenList,
                    kelasList: payload.kelasList,
                    seniList: payload.seniList,
                    jabatanList: payload.jabatanList,
                  }}
                  pesilat={payload.pesilat}
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function isPesertaType(value: string): value is PesertaType {
  return value === 'tanding' || value === 'seni' || value === 'official'
}

interface PesertaFormFieldsProps {
  type: PesertaType
  editId: string | null
  tournamentId: number
  options: {
    kontingenList: PesertaOption[]
    kelasList: PesertaOption[]
    seniList: PesertaOption[]
    jabatanList: PesertaOption[]
  }
  pesilat: PesertaEditRow | null
}

function PesertaFormFields({
  type,
  editId,
  tournamentId: initialTournamentId,
  options,
  pesilat,
}: PesertaFormFieldsProps) {
  const [tournamentId] = useState(initialTournamentId)
  const navigate = useNavigate()
  const create = useCreatePesertaMutation(type)
  const update = useUpdatePesertaMutation(type)
  const [nama, setNama] = useState(pesilat?.nama ?? '')
  const [kelas, setKelas] = useState(toSelectValue(pesilat?.kelas_id))
  const [kategoriSeni, setKategoriSeni] = useState(toSelectValue(pesilat?.kategori_seni_id))
  const [jabatan, setJabatan] = useState(toSelectValue(pesilat?.jabatan_id))
  const [kontingen, setKontingen] = useState(toSelectValue(pesilat?.kontingen_id))
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})

  const editing = editId !== null
  const submitting = create.isPending || update.isPending

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!event.currentTarget.reportValidity() || submitting) return

    setError(null)
    setFieldErrors({})

    const body: PesertaWriteBody = {
      nama,
      kontingen_id: toIdOrNull(kontingen),
    }
    if (type === 'tanding') body.kelas_id = toIdOrNull(kelas)
    else if (type === 'seni') body.kategori_seni_id = toIdOrNull(kategoriSeni)
    else body.jabatan_id = toIdOrNull(jabatan)

    const action = editing
      ? update.mutateAsync({ id: editId, body, tournamentId })
      : create.mutateAsync({ body, tournamentId })

    void action
      .then(() => navigate({ to: listPath(type) }))
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'Gagal menyimpan data.')
        if (cause instanceof ApiError && cause.fields) setFieldErrors(cause.fields)
      })
  }

  return (
    <form method="POST" onSubmit={handleSubmit}>
      {error ? (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      ) : null}
      <div className="row">
        <div className="mb-3 col-md-12">
          <label className="form-label" htmlFor="nama">
            Nama
          </label>
          <input
            type="text"
            className={fieldErrors.nama ? 'form-control is-invalid' : 'form-control'}
            id="nama"
            name="nama"
            value={nama}
            placeholder="Nama Peserta"
            required
            onChange={(event) => setNama(event.target.value)}
          />
          {fieldErrors.nama ? (
            <div className="invalid-feedback d-block">{fieldErrors.nama.join(' ')}</div>
          ) : null}
        </div>
      </div>
      <div className="row">
        {type === 'tanding' ? (
          <div className="mb-3 col-md-6">
            <label className="form-label" htmlFor="kelas">
              Kelas
            </label>
            <select
              className={fieldErrors.kelas_id ? 'form-control is-invalid' : 'form-control'}
              name="kelas"
              value={kelas}
              onChange={(event) => setKelas(event.target.value)}
            >
              <option value="">Pilih Kelas</option>
              {options.kelasList.map((kelasOption) => (
                <option key={kelasOption.id} value={kelasOption.id}>
                  {kelasOption.nama}
                </option>
              ))}
            </select>
            {fieldErrors.kelas_id ? (
              <div className="invalid-feedback d-block">{fieldErrors.kelas_id.join(' ')}</div>
            ) : null}
          </div>
        ) : type === 'seni' ? (
          <div className="mb-3 col-md-6">
            <label className="form-label" htmlFor="kategoriSeni">
              Kategori Seni
            </label>
            <select
              className={
                fieldErrors.kategori_seni_id ? 'form-control is-invalid' : 'form-control'
              }
              name="kategoriSeni"
              value={kategoriSeni}
              onChange={(event) => setKategoriSeni(event.target.value)}
            >
              <option value="">Pilih Kategori Seni</option>
              {options.seniList.map((seniOption) => (
                <option key={seniOption.id} value={seniOption.id}>
                  {seniOption.nama}
                </option>
              ))}
            </select>
            {fieldErrors.kategori_seni_id ? (
              <div className="invalid-feedback d-block">
                {fieldErrors.kategori_seni_id.join(' ')}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="mb-3 col-md-6">
            <label className="form-label" htmlFor="jabatan">
              Jabatan
            </label>
            <select
              className={fieldErrors.jabatan_id ? 'form-control is-invalid' : 'form-control'}
              name="jabatan"
              value={jabatan}
              onChange={(event) => setJabatan(event.target.value)}
            >
              <option value="">Pilih Jabatan</option>
              {options.jabatanList.map((jabatanOption) => (
                <option key={jabatanOption.id} value={jabatanOption.id}>
                  {jabatanOption.nama}
                </option>
              ))}
            </select>
            {fieldErrors.jabatan_id ? (
              <div className="invalid-feedback d-block">{fieldErrors.jabatan_id.join(' ')}</div>
            ) : null}
          </div>
        )}
        <div className="mb-3 col-md-6">
          <label className="form-label" htmlFor="kontingen">
            Kontingen
          </label>
          <select
            className={fieldErrors.kontingen_id ? 'form-control is-invalid' : 'form-control'}
            name="kontingen"
            value={kontingen}
            onChange={(event) => setKontingen(event.target.value)}
          >
            <option value="">Pilih Kontingen</option>
            {options.kontingenList.map((kontingenOption) => (
              <option key={kontingenOption.id} value={kontingenOption.id}>
                {kontingenOption.nama}
              </option>
            ))}
          </select>
          {fieldErrors.kontingen_id ? (
            <div className="invalid-feedback d-block">{fieldErrors.kontingen_id.join(' ')}</div>
          ) : null}
        </div>
      </div>
      <button type="submit" className="btn btn-primary" disabled={submitting}>
        {submitting ? 'Menyimpan…' : 'Simpan'}
      </button>
    </form>
  )
}

/** `null` FK → the empty `<option>` the legacy select starts on. */
function toSelectValue(id: number | null | undefined): string {
  return id === null || id === undefined ? '' : String(id)
}

/** Empty select → `null`; never `0` or `''` (the legacy INTEGER-FK bug). */
function toIdOrNull(value: string): number | null {
  if (value.trim() === '') return null
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

function listPath(type: PesertaType) {
  if (type === 'tanding') return '/peserta/tanding' as const
  if (type === 'seni') return '/peserta/seni' as const
  return '/peserta/official' as const
}
