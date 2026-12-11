import { useState } from 'react'
import type { FormEvent } from 'react'
import { useParams } from '@tanstack/react-router'
import type {
  PesertaEditRow,
  PesertaOption,
  PesertaType,
} from '@shared/peserta'
import { submitLegacyForm } from '../../lib/mutations'
import { usePesertaFormQuery, useTournamentRedirect } from './queries'

/**
 * `/peserta/create/:type` and `/peserta/edit/:type/:id` — port of
 * `resources/views/peserta/{create,edit}.edge`.
 *
 * The Edge views are one dynamic template each: the `type` path segment picks
 * the second select (`kelas` / `kategoriSeni` / `jabatan`) and the `@else`
 * branch means an unknown type renders the official form — preserved here by
 * falling back to `official` for the options while still posting the original
 * path `type`, exactly like the legacy hidden input. The handler reads `type`
 * from the body, not from the path.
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
              ) : payload ? (
                <PesertaFormFields
                  key={`${type}:${editId ?? 'create'}:${payload.pesilat?.id ?? ''}`}
                  type={type}
                  pathType={pathType}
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
  /** The raw `:type` path segment (posted as the hidden `type` field). */
  pathType: string
  editId: string | null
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
  pathType,
  editId,
  options,
  pesilat,
}: PesertaFormFieldsProps) {
  const [nama, setNama] = useState(pesilat?.nama ?? '')
  const [kelas, setKelas] = useState(toSelectValue(pesilat?.kelas_id))
  const [kategoriSeni, setKategoriSeni] = useState(toSelectValue(pesilat?.kategori_seni_id))
  const [jabatan, setJabatan] = useState(toSelectValue(pesilat?.jabatan_id))
  const [kontingen, setKontingen] = useState(toSelectValue(pesilat?.kontingen_id))
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const editing = editId !== null
  const action = editing ? `/peserta/update/${pathType}` : `/peserta/save/${pathType}`

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!event.currentTarget.reportValidity()) return

    setError(null)
    setSubmitting(true)

    // Same field set/order the Edge form posted; `type` comes from the body and
    // the unknown-type fallback falls into the handler's official branch.
    const fields: Record<string, string> = { type: pathType, nama, kontingen }
    if (editing) fields.id = editId
    if (type === 'tanding') fields.kelas = kelas
    else if (type === 'seni') fields.kategoriSeni = kategoriSeni
    else fields.jabatan = jabatan

    void submitLegacyForm(action, fields).catch((cause: unknown) => {
      setSubmitting(false)
      setError(cause instanceof Error ? cause.message : 'Gagal menyimpan data.')
    })
  }

  return (
    <form method="POST" action={action} onSubmit={handleSubmit}>
      {editing ? <input type="hidden" name="id" value={editId} /> : null}
      <input type="hidden" name="type" value={pathType} />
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
            className="form-control"
            id="nama"
            name="nama"
            value={nama}
            placeholder="Nama Peserta"
            required
            onChange={(event) => setNama(event.target.value)}
          />
        </div>
      </div>
      <div className="row">
        {type === 'tanding' ? (
          <div className="mb-3 col-md-6">
            <label className="form-label" htmlFor="kelas">
              Kelas
            </label>
            <select
              className="form-control"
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
          </div>
        ) : type === 'seni' ? (
          <div className="mb-3 col-md-6">
            <label className="form-label" htmlFor="kategoriSeni">
              Kategori Seni
            </label>
            <select
              className="form-control"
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
          </div>
        ) : (
          <div className="mb-3 col-md-6">
            <label className="form-label" htmlFor="jabatan">
              Jabatan
            </label>
            <select
              className="form-control"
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
          </div>
        )}
        <div className="mb-3 col-md-6">
          <label className="form-label" htmlFor="kontingen">
            Kontingen
          </label>
          <select
            className="form-control"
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
        </div>
      </div>
      <button type="submit" className="btn btn-primary" disabled={submitting}>
        Simpan
      </button>
    </form>
  )
}

/** `null` FK → the empty `<option>` the legacy select starts on. */
function toSelectValue(id: number | null | undefined): string {
  return id === null || id === undefined ? '' : String(id)
}
