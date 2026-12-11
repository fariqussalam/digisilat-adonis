/**
 * `/undian/seni` — draw table, ported from
 * `resources/views/undian/seni.edge`.
 *
 * Same card/table structure as the tanding page minus bracket and export.
 * The table class was `.datatables-kategori` (generic DataTables config, not
 * the 50-row undian one), so the shared `DataTable` uses the default page size.
 * Draw POSTs `{kategori, type:"seni"}` to `/undian/undi` with CSRF.
 */
import { useState } from 'react'
import { useSearch } from '@tanstack/react-router'
import type { UndianSeniPesilat } from '@shared/undian'
import { DataTable, type TableColumn } from '../../components/DataTable'
import { postLegacyJson } from '../../lib/mutations'
import { UndianDrawDialog } from './UndianDrawDialog'
import { UndianScreenState } from './UndianScreenState'
import { useUndianSeniQuery } from './queries'

const SENI_PATH = '/undian/seni'

/** `?kategori=<id>` from the router (`js-auto-submit` keeps it in the URL). */
function useKategoriParam(): string | undefined {
  const search = useSearch({ strict: false }) as Record<string, unknown>
  return typeof search.kategori === 'string' && search.kategori !== ''
    ? search.kategori
    : undefined
}

function goToKategori(kategori: string): void {
  window.location.assign(
    kategori ? `${SENI_PATH}?kategori=${encodeURIComponent(kategori)}` : SENI_PATH,
  )
}

export function UndianSeni() {
  const kategoriParam = useKategoriParam()
  const screen = useUndianSeniQuery(kategoriParam)
  const page = screen.data?.data

  const [drawOpen, setDrawOpen] = useState(false)
  const [drawBusy, setDrawBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const undian = page?.undian ?? null
  const locked = undian?.is_locked === 1
  const pesilatList = page?.pesilatList ?? []
  const showTable = pesilatList.length > 0

  async function handleDraw(): Promise<void> {
    if (!page?.kategori) return
    setDrawBusy(true)
    setActionError(null)
    try {
      await postLegacyJson('/undian/undi', { kategori: page.kategori, type: 'seni' })
      await screen.refetch()
      setDrawOpen(false)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Gagal mengundi peserta.')
    } finally {
      setDrawBusy(false)
    }
  }

  const columns: TableColumn<UndianSeniPesilat>[] = [
    {
      id: 'no',
      name: 'No',
      width: '5%',
      sortable: false,
      selector: (_row, index) => (index ?? 0) + 1,
      cell: (_row, index) => (index ?? 0) + 1,
    },
    {
      id: 'nama',
      name: 'Nama',
      width: '40%',
      sortable: true,
      selector: (row) => row.nama ?? '',
      cell: (row) => row.nama ?? '',
    },
    {
      id: 'kategori',
      name: 'Kategori',
      width: '20%',
      sortable: true,
      selector: (row) => row.kategoriSeni?.nama ?? '',
      cell: (row) => row.kategoriSeni?.nama ?? '',
    },
    {
      id: 'kontingen',
      name: 'Kontingen',
      width: '20%',
      sortable: true,
      selector: (row) => row.kontingen?.nama ?? '',
      cell: (row) => row.kontingen?.nama ?? '',
    },
    {
      id: 'nomor_undian',
      name: 'Nomor Undian',
      width: '15%',
      sortable: true,
      selector: (row) => row.nomor_undian,
      cell: (row) => row.nomor_undian,
    },
  ]

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Undian Seni</h3>
        </div>
      </div>

      {screen.isError ? (
        <div className="row">
          <div className="col-12">
            <div className="card">
              <div className="card-body">
                <UndianScreenState
                  isPending={false}
                  isError
                  errorMessage={screen.error instanceof Error ? screen.error.message : undefined}
                  isFetching={screen.isFetching}
                  onRetry={() => void screen.refetch()}
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div className="row">
        <div className="card">
          <div className="col-5">
            <div style={{ paddingTop: 20 }}>
              <form>
                <div className="mb-3 row">
                  <label className="col-form-label col-sm-2" htmlFor="kategori-filter">
                    Kategori Seni
                  </label>
                  <div className="col-sm-6 pl-0">
                    <select
                      id="kategori-filter"
                      name="kategori"
                      className="form-control js-select2 js-auto-submit"
                      data-placeholder="Pilih Kelas"
                      value={kategoriParam ?? page?.kategori ?? ''}
                      disabled={!page}
                      onChange={(event) => goToKategori(event.target.value)}
                    >
                      <option value="" />
                      {(page?.kategoriSeniList ?? []).map((kategori) => (
                        <option key={kategori.id} value={kategori.id}>
                          {kategori.nama}
                        </option>
                      ))}
                    </select>
                  </div>
                  {locked ? (
                    <label className="col-form-label col-sm-4">
                      <b>Undian Dikunci</b>
                    </label>
                  ) : null}
                </div>
              </form>
              {screen.isPending ? <UndianScreenState isPending isError={false} errorMessage={undefined} isFetching={false} onRetry={() => undefined} /> : null}
            </div>
          </div>
        </div>
      </div>

      {showTable ? (
        <div className="row">
          <div className="col-12">
            <div className="card">
              <div className="card-header">
                <div className="float-end">
                  {undian && !locked ? (
                    <>
                      <a
                        href={`/undian/lock?tipe=seni&id=${undian.id}`}
                        className="btn btn-danger"
                      >
                        Kunci Undian
                      </a>
                      <button
                        type="button"
                        className="btn btn-primary js-undian-undi"
                        data-kategori={page?.kategori}
                        data-type="seni"
                        data-peserta-undian={(page?.pesilatNamaList ?? []).join(',')}
                        onClick={() => {
                          setActionError(null)
                          setDrawOpen(true)
                        }}
                      >
                        Undi
                      </button>
                    </>
                  ) : null}
                </div>
                <h5 className="card-title">Daftar Pesilat</h5>
              </div>
              <div className="card-body">
                {actionError ? (
                  <div className="alert alert-danger" role="alert">
                    {actionError}
                  </div>
                ) : null}
                <DataTable
                  className="datatables-kategori"
                  columns={columns}
                  data={[...pesilatList]}
                  keyField="id"
                  searchPlaceholder="Cari peserta…"
                  searchText={(row) =>
                    `${row.nama ?? ''} ${row.kategoriSeni?.nama ?? ''} ${row.kontingen?.nama ?? ''} ${row.nomor_undian}`
                  }
                  noDataText="Belum ada peserta."
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <UndianDrawDialog
        open={drawOpen}
        names={page?.pesilatNamaList ?? []}
        busy={drawBusy}
        error={actionError}
        onClose={() => {
          if (!drawBusy) setDrawOpen(false)
        }}
        onDraw={() => void handleDraw()}
      />
    </div>
  )
}
