import { Feather } from '../../components/Feather'
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import type { PesertaGroupWriteBody, PesertaOption } from '@shared/peserta'
import { ApiError } from '../../api'
import { useTid } from '../../lib/tournament'
import { useCreatePesertaGroupMutation } from '../../features/participants/mutations'
import { usePesertaGroupFormQuery } from './queries'

/**
 * `/peserta/create-group/:type` and `/peserta/create-group-seni` — port of
 * `resources/views/peserta/create-group-tanding.edge` and
 * `create-group-seni.edge`, plus the Mustache row cloning from
 * `public/js/digisilat-admin.js`.
 *
 * Variant selection keeps the frozen page semantics:
 * - `/peserta/create-group-seni` is the seni variant (`kategori` selects),
 * - **every** `/peserta/create-group/:type` URL renders the tanding variant
 *   (`kelas` selects), even when `:type` is not `tanding` — the legacy controller
 *   always rendered `create-group-tanding.edge`.
 *
 * Rows are React state (the legacy page cloned a Mustache template). Submission
 * is one typed `POST /api/turnamen/:tid/participants/groups/:type` with an ordered `members`
 * array and explicit ids; the server inserts the whole group in one transaction
 * and reports the failing member as `members/<index>/<field>`.
 */
export function PesertaGroupForm() {
  const { pathname } = useLocation()
  const seniGroup = /(^|\/)create-group-seni\/?$/.test(pathname)

  const variant = seniGroup ? 'seni' : 'tanding'
  const query = usePesertaGroupFormQuery(variant)
  const payload = query.data?.data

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
  kontingenList: PesertaOption[]
  itemList: PesertaOption[]
}

function PesertaGroupFormBody({
  variant,
  kontingenList,
  itemList,
}: PesertaGroupFormBodyProps) {
  const tid = useTid()
  const navigate = useNavigate()
  const group = useCreatePesertaGroupMutation()
  const [kontingen, setKontingen] = useState('')
  const [rows, setRows] = useState<MemberRow[]>([{ key: 1, nama: '', item: '' }])
  const [error, setError] = useState<string | null>(null)
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({})
  const nextKey = useRef(2)
  const submitting = group.isPending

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
    setRowErrors({})

    const kontingenId = toIdOrNull(kontingen)
    if (kontingenId === null) {
      setError('Pilih kontingen terlebih dahulu.')
      return
    }

    const body: PesertaGroupWriteBody = {
      kontingen_id: kontingenId,
      members: rows.map((row) => ({
        nama: row.nama,
        ...(seni
          ? { kategori_seni_id: toIdOrNull(row.item) }
          : { kelas_id: toIdOrNull(row.item) }),
      })),
    }

    void group
      .mutateAsync({ type: variant, body })
      .then(() =>
        navigate(
          seni
            ? { to: '/turnamen/$tid/peserta/seni', params: { tid: String(tid) } }
            : { to: '/turnamen/$tid/peserta/tanding', params: { tid: String(tid) } },
        ),
      )
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'Gagal menyimpan data.')
        if (!(cause instanceof ApiError) || !cause.fields) return
        // Server field keys are `members/<0-based index>/<field>`.
        const next: Record<number, string> = {}
        for (const [field, messages] of Object.entries(cause.fields)) {
          const match = /^members\/(\d+)\//.exec(field)
          if (!match) continue
          const index = Number(match[1])
          next[index] = messages.join(' ')
        }
        setRowErrors(next)
      })
  }

  return (
    <>
      <form id="peserta-group-form" method="POST" onSubmit={handleSubmit}>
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
        {rows.map((row, index) => (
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
                className={rowErrors[index] ? 'form-control is-invalid' : 'form-control'}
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
              {rowErrors[index] ? (
                <div className="invalid-feedback d-block">{rowErrors[index]}</div>
              ) : null}
            </div>
            {rows.length > 1 ? (
              <div className="mb-3 col-md-2 d-flex align-items-end">
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => removeRow(row.key)}
                  aria-label={`Hapus baris ${row.nama || row.key}`}
                >
                  <Feather name="trash" />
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


/** Empty select → `null`; never `0` or `''`. */
function toIdOrNull(value: string): number | null {
  if (value.trim() === '') return null
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}
