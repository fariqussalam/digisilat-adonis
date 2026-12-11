import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useLocation, useParams } from '@tanstack/react-router'
import type { PesertaOption } from '@shared/peserta'
import { submitGroupForm } from './submitGroupForm'
import { usePesertaGroupFormQuery, useTournamentRedirect } from './queries'

/**
 * `/peserta/create-group/:type` and `/peserta/create-group-seni` — port of
 * `resources/views/peserta/create-group-tanding.edge` and
 * `create-group-seni.edge`, plus the Mustache row cloning from
 * `public/js/digisilat-admin.js`.
 *
 * Variant selection mirrors the frozen routes:
 * - `/peserta/create-group-seni` is the seni variant (`kategori` selects, empty
 *   hidden `type`, POST `/peserta/save-group-seni`),
 * - **every** `/peserta/create-group/:type` URL renders the tanding variant
 *   (`kelas` selects, hidden `type` from the path, POST `/peserta/save-group/:type`),
 *   even when `:type` is not `tanding` — the legacy controller always rendered
 *   `create-group-tanding.edge`.
 *
 * Rows are React state (the legacy page cloned a Mustache template); the form
 * posts one `nama` + one `kelas`/`kategori` per row, which the existing handler
 * reads as arrays (`savePesertaGroup` / `savePesertaSeniGroup`).
 */
export function PesertaGroupForm() {
  const { pathname } = useLocation()
  const params = useParams({ strict: false }) as { type?: string }
  const seniGroup = /(^|\/)create-group-seni\/?$/.test(pathname)
  const pathType = params.type ?? ''

  const variant = seniGroup ? 'seni' : 'tanding'
  const query = usePesertaGroupFormQuery(variant)
  const payload = query.data?.data

  useTournamentRedirect(payload?.tournament)

  const action = seniGroup ? '/peserta/save-group-seni' : `/peserta/save-group/${pathType}`
  // Legacy `create-group-seni` has no `:type` param, so the hidden input is empty.
  const hiddenType = seniGroup ? '' : pathType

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
                <PesertaGroupFormBody
                  key={variant}
                  variant={variant}
                  action={action}
                  hiddenType={hiddenType}
                  kontingenList={payload.kontingenList}
                  itemList={
                    payload.type === 'tanding' ? payload.kelasList : payload.kategoriList
                  }
                />
              ) : null}
            </div>
          </div>
          <button
            type="submit"
            form="peserta-group-form"
            className="btn btn-primary float-end"
          >
            Simpan
          </button>
        </div>
      </div>
    </div>
  )
}

interface MemberRow {
  key: number
  nama: string
  item: string
}

interface PesertaGroupFormBodyProps {
  variant: 'tanding' | 'seni'
  action: string
  hiddenType: string
  kontingenList: PesertaOption[]
  itemList: PesertaOption[]
}

function PesertaGroupFormBody({
  variant,
  action,
  hiddenType,
  kontingenList,
  itemList,
}: PesertaGroupFormBodyProps) {
  const [kontingen, setKontingen] = useState('')
  const [rows, setRows] = useState<MemberRow[]>([{ key: 1, nama: '', item: '' }])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nextKey = useRef(2)

  const seni = variant === 'seni'
  const itemField = seni ? 'kategori' : 'kelas'
  const itemLabel = seni ? 'Kategori Seni' : 'Kelas'
  const itemPlaceholder = seni ? 'Pilih Kategori' : 'Pilih Kelas'

  const addRow = () => {
    const key = nextKey.current
    nextKey.current += 1
    setRows((current) => [...current, { key, nama: '', item: '' }])
  }

  const removeRow = (key: number) => {
    setRows((current) => (current.length > 1 ? current.filter((row) => row.key !== key) : current))
  }

  const updateRow = (key: number, patch: Partial<Pick<MemberRow, 'nama' | 'item'>>) => {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!event.currentTarget.reportValidity()) return

    setError(null)
    setSubmitting(true)

    // One `nama` + one `kelas`/`kategori` per row, in row order; the body parser
    // collects the repeated names into arrays for `savePesertaGroup`.
    const fields: Array<[string, string]> = [
      ['type', hiddenType],
      ['kontingen', kontingen],
    ]
    for (const row of rows) {
      fields.push(['nama', row.nama])
      fields.push([itemField, row.item])
    }

    void submitGroupForm(action, fields).catch((cause: unknown) => {
      setSubmitting(false)
      setError(cause instanceof Error ? cause.message : 'Gagal menyimpan data.')
    })
  }

  return (
    <>
      <form id="peserta-group-form" method="POST" action={action} onSubmit={handleSubmit}>
        <input type="hidden" name="type" value={hiddenType} />
        {error ? (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        ) : null}
        <div className="row mb-4">
          <div className="mb-3 col-md-8">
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
              {kontingenList.map((kontingenOption) => (
                <option key={kontingenOption.id} value={kontingenOption.id}>
                  {kontingenOption.nama}
                </option>
              ))}
            </select>
          </div>
        </div>
        {rows.map((row) => (
          <div className="row" key={row.key}>
            <div className="mb-3 col-md-4">
              <label className="form-label" htmlFor={`nama-${row.key}`}>
                Nama
              </label>
              <input
                type="text"
                className="form-control"
                id={`nama-${row.key}`}
                name="nama"
                value={row.nama}
                placeholder="Nama Peserta"
                required
                onChange={(event) => updateRow(row.key, { nama: event.target.value })}
              />
            </div>
            <div className="mb-3 col-md-6">
              <label className="form-label" htmlFor={`item-${row.key}`}>
                {itemLabel}
              </label>
              <select
                className="form-control"
                id={`item-${row.key}`}
                name={itemField}
                value={row.item}
                onChange={(event) => updateRow(row.key, { item: event.target.value })}
              >
                <option value="">{itemPlaceholder}</option>
                {itemList.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.nama}
                  </option>
                ))}
              </select>
            </div>
            {rows.length > 1 ? (
              <div className="mb-3 col-md-2 d-flex align-items-end">
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => removeRow(row.key)}
                  aria-label={`Hapus baris ${row.nama || row.key}`}
                >
                  <i className="fas fa-trash" />
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </form>
      <button
        type="button"
        className="btn btn-sm btn-dark"
        onClick={addRow}
        disabled={submitting}
      >
        Tambah
      </button>
    </>
  )
}
