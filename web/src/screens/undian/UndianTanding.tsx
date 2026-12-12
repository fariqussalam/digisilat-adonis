/**
 * `/undian/tanding` — draw table + bracket, ported from
 * `resources/views/undian/tanding.edge`.
 *
 * The card/header/column markup, column order (`No / Nama / Kelas / Kontingen /
 * Nomor Undian`) and the Indonesian copy are the legacy ones. DataTables is the
 * shared `DataTable` (50 rows per page, like `.datatables-undian`); the draw
 * action still POSTs `{kategori, type:"tanding"}` to `/undian/undi` with CSRF
 * via the typed draw mutation, then invalidates the screen query instead of
 * reloading the page. Locking is an explicit POST (the legacy GET side effect is
 * not reachable from this screen anymore).
 *
 * The legacy quirk "no draw row -> no Undi/Kunci/Export buttons" is preserved:
 * the first draw needs a pre-existing `undian` row.
 */
import { useMemo, useState } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import type { UndianTandingPesilat } from '@shared/undian'
import { Bracket } from '../../components/bracket/Bracket'
import { parseBracketTemplate } from '../../components/bracket/bracketData'
import { DataTable, type TableColumn } from '../../components/DataTable'
import {
  useDrawMutation,
  useExportDrawMutation,
  useLockDrawMutation,
} from '../../features/draws/mutations'
import { UndianDrawDialog } from './UndianDrawDialog'
import { UndianScreenState } from './UndianScreenState'
import { useUndianTandingQuery } from './queries'

const TANDING_PATH = '/undian/tanding'

/** `?kelas=<id>` from the router (`js-auto-submit` keeps it in the URL). */
function useKelasParam(): string | undefined {
  const search = useSearch({ strict: false }) as Record<string, unknown>
  return typeof search.kelas === 'string' && search.kelas !== '' ? search.kelas : undefined
}

function goToKelas(kelas: string): void {
  window.location.assign(kelas ? `${TANDING_PATH}?kelas=${encodeURIComponent(kelas)}` : TANDING_PATH)
}

export function UndianTanding() {
  const kelasParam = useKelasParam()
  const navigate = useNavigate()
  const screen = useUndianTandingQuery(kelasParam)
  const page = screen.data?.data
  const drawMutation = useDrawMutation(page?.tournament.id)
  const lockMutation = useLockDrawMutation(page?.tournament.id)
  const exportMutation = useExportDrawMutation(page?.tournament.id)

  const [drawOpen, setDrawOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const drawBusy = drawMutation.isPending || lockMutation.isPending
  const exporting = exportMutation.isPending

  const undian = page?.undian ?? null
  const locked = undian?.is_locked === 1
  const pesilatList = page?.pesilatList ?? []
  const showTable = pesilatList.length > 0

  /** `undefined` = no draw yet (legacy left the wrapper empty). */
  const bracketState = useMemo(() => {
    const template = page?.templateBagan
    if (template === undefined) return { kind: 'none' as const }
    if (template === null) {
      return { kind: 'error' as const, message: 'Template bagan tidak tersedia.' }
    }
    try {
      const parsed = parseBracketTemplate(template)
      const jumlah = page?.jumlahPeserta ?? 0
      const entry = parsed.brackets[String(jumlah)]
      if (!entry) {
        return {
          kind: 'error' as const,
          message: `Bagan untuk ${jumlah} peserta tidak tersedia pada template.`,
        }
      }
      return { kind: 'ready' as const, entry }
    } catch (error) {
      return {
        kind: 'error' as const,
        message: error instanceof Error ? error.message : 'Template bagan tidak valid.',
      }
    }
  }, [page?.templateBagan, page?.jumlahPeserta])

  async function handleDraw(): Promise<void> {
    if (!page?.kelas) return
    setActionError(null)
    try {
      await drawMutation.mutateAsync({
        type: 'tanding',
        kategori_id: Number(page.kelas),
      })
      setDrawOpen(false)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Gagal mengundi peserta.')
    }
  }

  async function handleLock(): Promise<void> {
    if (!undian) return
    setActionError(null)
    try {
      const response = await lockMutation.mutateAsync(undian.id)
      const lockedUndian = response.data.undian
      await navigate({
        to: '/undian/tanding',
        search: { kelas: String(lockedUndian.kelas_id ?? page?.kelas ?? '') },
      })
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Gagal mengunci undian.')
    }
  }

  async function handleExport(): Promise<void> {
    if (!undian) return
    setActionError(null)
    try {
      const response = await exportMutation.mutateAsync(undian.id)
      // Missing bracket sheet returns `filename: null`; the legacy UI did nothing.
      const filename = response.data.filename
      if (filename) {
        window.location.assign(`/file/download?filename=${encodeURIComponent(filename)}`)
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Gagal mengekspor undian.')
    }
  }

  const columns: TableColumn<UndianTandingPesilat>[] = [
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
      selector: (row) => row.nama,
      cell: (row) => row.nama,
    },
    {
      id: 'kelas',
      name: 'Kelas',
      width: '20%',
      sortable: true,
      selector: (row) => row.kelas?.nama ?? '',
      cell: (row) => row.kelas?.nama ?? '',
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
          <h3>Undian Tanding</h3>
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
                  <label className="col-form-label col-sm-2" htmlFor="kelas-filter">
                    <b>Kelas</b>
                  </label>
                  <div className="col-sm-6 pl-0">
                    <select
                      id="kelas-filter"
                      name="kelas"
                      className="form-control js-select2 js-auto-submit"
                      data-placeholder="Pilih Kelas"
                      value={kelasParam ?? page?.kelas ?? ''}
                      disabled={!page}
                      onChange={(event) => goToKelas(event.target.value)}
                    >
                      <option value="" />
                      {(page?.kelasList ?? []).map((kelas) => (
                        <option key={kelas.id} value={kelas.id}>
                          {kelas.nama}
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
                  {undian ? (
                    <button
                      type="button"
                      className="btn btn-success js-undian-export-to-excel"
                      data-undian={undian.id}
                      onClick={() => void handleExport()}
                      disabled={exporting}
                    >
                      {exporting ? 'Exporting...' : 'Export To Excel'}
                    </button>
                  ) : null}
                  {!locked ? (
                    <>
                      {undian ? <button
                        type="button"
                        className="btn btn-danger"
                        onClick={() => void handleLock()}
                        disabled={lockMutation.isPending}
                      >
                        {lockMutation.isPending ? 'Mengunci…' : 'Kunci Undian'}
                      </button> : null}
                      <button
                        type="button"
                        className="btn btn-primary js-undian-undi"
                        data-kategori={page?.kelas}
                        data-type="tanding"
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
                  className="datatables-undian"
                  columns={columns}
                  data={[...pesilatList]}
                  keyField="id"
                  searchPlaceholder="Cari peserta…"
                  searchText={(row) =>
                    `${row.nama} ${row.kelas?.nama ?? ''} ${row.kontingen?.nama ?? ''} ${row.nomor_undian}`
                  }
                  paginationPerPage={50}
                  paginationRowsPerPageOptions={[50]}
                  noDataText="Belum ada peserta."
                />
              </div>
            </div>
          </div>

          <div className="col-12">
            <div className="card">
              <div className="card-header">
                <h5 className="card-title">Bagan</h5>
              </div>
              <div className="card-body js-bracket-wrapper">
                {bracketState.kind === 'ready' ? (
                  <div className="js-bracket" data-jumlah={page?.jumlahPeserta}>
                    <Bracket
                      entry={bracketState.entry}
                      peserta={pesilatList}
                      teamWidth={300}
                      ariaLabel="Bagan undian tanding"
                    />
                  </div>
                ) : null}
                {bracketState.kind === 'error' ? (
                  <div className="alert alert-danger mb-0" role="alert">
                    {bracketState.message}
                  </div>
                ) : null}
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
