import type { TournamentRow } from '@shared/tournament'
import { DataTable, type TableColumn } from '../../components/DataTable'
import { useCsrfQuery, useTournamentsQuery } from '../../queries'

/**
 * Tournament list, ported from `resources/views/tournament/index.edge`.
 *
 * The legacy card/header markup is unchanged. The DataTables widget is replaced
 * by the shared `DataTable` (search, sort, pagination). Activate/delete stay
 * native POSTs with `id` + `_csrf`, so the server-side transaction is untouched.
 */
export function TournamentList() {
  const tournaments = useTournamentsQuery()
  const csrf = useCsrfQuery()
  const csrfToken = csrf.data?.data.token

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Turnamen</h3>
        </div>
      </div>
      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-header">
              <a href="/tournament/create" className="float-end btn btn-primary">
                <i className="fas fa-plus" /> Tambah Turnamen
              </a>
              <h5 className="card-title">Daftar Turnamen</h5>
            </div>
            <div className="card-body">
              {csrf.isError ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-message">
                    Gagal memuat token keamanan.{' '}
                    <button
                      type="button"
                      className="btn btn-sm btn-link p-0 align-baseline"
                      onClick={() => void csrf.refetch()}
                      disabled={csrf.isFetching}
                    >
                      {csrf.isFetching ? 'Memuat…' : 'Coba lagi'}
                    </button>
                    {csrf.error instanceof Error ? (
                      <div className="small mt-1">{csrf.error.message}</div>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <TournamentListBody
                tournaments={tournaments.data?.data.tournaments}
                isPending={tournaments.isPending}
                isError={tournaments.isError}
                isFetching={tournaments.isFetching}
                errorMessage={tournaments.error instanceof Error ? tournaments.error.message : undefined}
                onRetry={() => void tournaments.refetch()}
                csrfToken={csrfToken}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

interface TournamentListBodyProps {
  tournaments: ReadonlyArray<TournamentRow> | undefined
  isPending: boolean
  isError: boolean
  isFetching: boolean
  errorMessage: string | undefined
  onRetry: () => void
  /** `undefined` until `GET /api/v2/csrf` answers; forms stay disabled then. */
  csrfToken: string | undefined
}

function TournamentListBody({
  tournaments,
  isPending,
  isError,
  isFetching,
  errorMessage,
  onRetry,
  csrfToken,
}: TournamentListBodyProps) {
  if (isPending) {
    return <p className="mb-0">Memuat…</p>
  }

  if (isError) {
    return (
      <div className="alert alert-danger" role="alert">
        <div className="alert-message">
          Gagal memuat data.{' '}
          <button
            type="button"
            className="btn btn-sm btn-link p-0 align-baseline"
            onClick={onRetry}
            disabled={isFetching}
          >
            {isFetching ? 'Memuat…' : 'Coba lagi'}
          </button>
          {errorMessage ? <div className="small mt-1">{errorMessage}</div> : null}
        </div>
      </div>
    )
  }

  if (!tournaments || tournaments.length === 0) {
    return <p className="mb-0">Belum ada turnamen.</p>
  }

  const columns: TableColumn<TournamentRow>[] = [
    {
      id: 'no',
      name: 'No',
      width: '60px',
      sortable: false,
      selector: (_row, index) => (index ?? 0) + 1,
      cell: (_row, index) => (index ?? 0) + 1,
    },
    { id: 'nama', name: 'Nama', selector: (row) => row.nama, sortable: true, grow: 2 },
    { id: 'tempat', name: 'Tempat', selector: (row) => row.tempat ?? '', sortable: true },
    { id: 'waktu', name: 'Waktu', selector: (row) => row.waktu ?? '', sortable: true },
    {
      id: 'aktif',
      name: 'Aktif',
      width: '120px',
      sortable: false,
      cell: (tournament) =>
        tournament.is_active === 1 ? (
          <span className="badge bg-success">Aktif</span>
        ) : (
          <form
            method="post"
            action="/tournament/activate"
            className="d-inline"
            onSubmit={(event) => {
              // Same confirmation copy as the legacy `vex.dialog.confirm`.
              if (!window.confirm('Yakin ingin mengaktifkan turnamen ?')) {
                event.preventDefault()
              }
            }}
          >
            <input type="hidden" name="id" value={tournament.id} />
            <input type="hidden" name="_csrf" value={csrfToken ?? ''} />
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={!csrfToken}
              title={csrfToken ? undefined : 'Menunggu token keamanan…'}
            >
              Aktifkan
            </button>
          </form>
        ),
    },
    {
      id: 'aksi',
      name: '',
      width: '120px',
      button: true,
      sortable: false,
      cell: (tournament) => (
        <div className="d-flex gap-1">
          <a
            href={`/tournament/edit/${tournament.id}`}
            className="btn btn-sm btn-info"
            aria-label={`Edit ${tournament.nama}`}
          >
            <i className="fas fa-edit" />
          </a>
          {tournament.is_active === 1 ? null : (
            <form
              method="post"
              action="/tournament/delete"
              className="d-inline"
              onSubmit={(event) => {
                if (!window.confirm('Yakin ingin menghapus turnamen ?')) {
                  event.preventDefault()
                }
              }}
            >
              <input type="hidden" name="id" value={tournament.id} />
              <input type="hidden" name="_csrf" value={csrfToken ?? ''} />
              <button
                type="submit"
                className="btn btn-sm btn-danger"
                disabled={!csrfToken}
                title={csrfToken ? undefined : 'Menunggu token keamanan…'}
                aria-label={`Hapus ${tournament.nama}`}
              >
                <i className="fas fa-trash" />
              </button>
            </form>
          )}
        </div>
      ),
    },
  ]

  return (
    <DataTable
      columns={columns}
      data={[...tournaments]}
      keyField="id"
      searchPlaceholder="Cari turnamen…"
      searchText={(row) => `${row.nama} ${row.tempat ?? ''} ${row.waktu ?? ''}`}
      defaultSortFieldId="nama"
      noDataText="Belum ada turnamen."
    />
  )
}
