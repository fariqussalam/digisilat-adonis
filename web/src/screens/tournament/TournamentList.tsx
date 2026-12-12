import { Link } from '@tanstack/react-router'
import type { TournamentRow } from '@shared/tournament'
import { DataTable, type TableColumn } from '../../components/DataTable'
import { useTournamentsQuery } from '../../features/tournaments/queries'
import {
  useActivateTournamentMutation,
  useDeleteTournamentMutation,
  useTournamentDataMutation,
} from '../../features/tournaments/mutations'

/**
 * Tournament list, ported from `resources/views/tournament/index.edge`.
 *
 * The card/header markup and Indonesian copy are unchanged. Activation and
 * deletion now call the typed API through Query mutations and invalidate the
 * tournament query tree, so the table updates without a document reload. The
 * same confirmation text and the "active row cannot be deleted" rule stay.
 */
export function TournamentList() {
  const tournaments = useTournamentsQuery()
  const activate = useActivateTournamentMutation()
  const remove = useDeleteTournamentMutation()

  const data = useTournamentDataMutation()
  const actionError = activate.error ?? remove.error ?? data.error
  const busy = activate.isPending || remove.isPending || data.isPending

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
              <Link to="/tournament/create" className="float-end btn btn-primary">
                <i className="fas fa-plus" /> Tambah Turnamen
              </Link>
              <h5 className="card-title">Daftar Turnamen</h5>
            </div>
            <div className="card-body">
              {actionError ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-message">
                    {actionError instanceof Error ? actionError.message : 'Tindakan gagal.'}
                  </div>
                </div>
              ) : null}
              {data.isSuccess && (
                <p role="status">{data.variables.action === 'seed' ? 'Data contoh ditambahkan.' : 'Data turnamen dikosongkan.'}</p>
              )}
              <TournamentListBody
                tournaments={tournaments.data?.data.tournaments}
                isPending={tournaments.isPending}
                isError={tournaments.isError}
                isFetching={tournaments.isFetching}
                errorMessage={tournaments.error instanceof Error ? tournaments.error.message : undefined}
                onRetry={() => void tournaments.refetch()}
                activatingId={activate.isPending ? activate.variables : undefined}
                deletingId={remove.isPending ? remove.variables : undefined}
                busy={busy}
                onData={(row, action) => {
                  const prompt = action === 'seed'
                    ? `Tambahkan data contoh ke ${row.nama}?`
                    : `Hapus semua peserta, kategori, jadwal dan hasil ${row.nama}? Turnamen tetap tersimpan.`
                  if (window.confirm(prompt)) data.mutate({ id: row.id, action })
                }}
                onActivate={(id) => {
                  data.reset()
                  if (!window.confirm('Yakin ingin mengaktifkan turnamen ?')) return
                  activate.mutate(id)
                }}
                onDelete={(id) => {
                  data.reset()
                  if (!window.confirm('Yakin ingin menghapus turnamen ?')) return
                  remove.mutate(id)
                }}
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
  activatingId: string | number | undefined
  deletingId: string | number | undefined
  busy: boolean
  onData: (row: TournamentRow, action: 'seed' | 'clear-data') => void
  onActivate: (id: number) => void
  onDelete: (id: number) => void
}

function TournamentListBody({
  tournaments,
  isPending,
  isError,
  isFetching,
  errorMessage,
  onRetry,
  activatingId,
  deletingId,
  busy,
  onData,
  onActivate,
  onDelete,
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
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy}
            aria-busy={activatingId === tournament.id}
            title={activatingId === tournament.id ? 'Mengaktifkan…' : undefined}
            onClick={() => onActivate(tournament.id)}
          >
            {activatingId === tournament.id ? 'Mengaktifkan…' : 'Aktifkan'}
          </button>
        ),
    },
    {
      id: 'data',
      name: 'Data',
      width: '215px',
      sortable: false,
      cell: (row) => (
        <div className="d-flex gap-1">
          <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy}
            onClick={() => onData(row, 'seed')}>Isi contoh</button>
          <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy}
            onClick={() => onData(row, 'clear-data')}>Kosongkan</button>
        </div>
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
          <Link
            to="/tournament/edit/$id"
            params={{ id: String(tournament.id) }}
            className="btn btn-sm btn-info"
            aria-label={`Edit ${tournament.nama}`}
          >
            <i className="fas fa-edit" />
          </Link>
          {tournament.is_active === 1 ? null : (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busy}
              aria-busy={deletingId === tournament.id}
              aria-label={`Hapus ${tournament.nama}`}
              title={deletingId === tournament.id ? 'Menghapus…' : undefined}
              onClick={() => onDelete(tournament.id)}
            >
              <i className="fas fa-trash" />
            </button>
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
