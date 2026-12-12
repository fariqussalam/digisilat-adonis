import Toast from 'react-bootstrap/Toast'
import { useConfirm } from '../../components/Confirm'
import { Feather } from '../../components/Feather'
import { Link } from '@tanstack/react-router'
import type { TournamentRow } from '@shared/tournament'
import { DataTable, type TableColumn } from '../../components/DataTable'
import { useTournamentsQuery } from '../../features/tournaments/queries'
import {
  useDeleteTournamentMutation,
  useTournamentDataMutation,
} from '../../features/tournaments/mutations'

/**
 * Tournament list (the `/` page), ported from `resources/views/tournament/index.edge`.
 *
 * The card/header markup and Indonesian copy are unchanged. A tournament name
 * opens its home (`/turnamen/<id>`). Delete and the sample-data actions call the
 * typed API and invalidate the affected queries, so the table updates without a
 * document reload.
 */
export function TournamentList() {
  const confirm = useConfirm()
  const tournaments = useTournamentsQuery()
  const remove = useDeleteTournamentMutation()
  const data = useTournamentDataMutation()
  const actionError = remove.error ?? data.error
  const busy = remove.isPending || data.isPending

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
              <Link to="/turnamen/baru" className="float-end btn btn-primary">
                <Feather name="plus" /> Tambah Turnamen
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
                <Toast role="status" onClose={() => data.reset()} autohide delay={5000}>
                  <Toast.Body>{data.variables.action === 'seed' ? 'Data contoh ditambahkan.' : 'Data turnamen dikosongkan.'}</Toast.Body>
                </Toast>
              )}
              <TournamentListBody
                tournaments={tournaments.data?.data.tournaments}
                isPending={tournaments.isPending}
                isError={tournaments.isError}
                isFetching={tournaments.isFetching}
                errorMessage={tournaments.error instanceof Error ? tournaments.error.message : undefined}
                onRetry={() => void tournaments.refetch()}
                deletingId={remove.isPending ? remove.variables : undefined}
                busy={busy}
                onData={async (row, action) => {
                  const prompt = action === 'seed'
                    ? `Tambahkan data contoh ke ${row.nama}?`
                    : `Hapus semua peserta, kategori, jadwal dan hasil ${row.nama}? Turnamen tetap tersimpan.`
                  if (await confirm(prompt)) data.mutate({ id: row.id, action })
                }}
                onDelete={async (id) => {
                  data.reset()
                  if (!await confirm('Yakin ingin menghapus turnamen ?')) return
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
  deletingId: number | undefined
  busy: boolean
  onData: (row: TournamentRow, action: 'seed' | 'clear-data') => void
  onDelete: (id: number) => void
}

function TournamentListBody({
  tournaments,
  isPending,
  isError,
  isFetching,
  errorMessage,
  onRetry,
  deletingId,
  busy,
  onData,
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
    {
      id: 'nama',
      name: 'Nama',
      selector: (row) => row.nama,
      sortable: true,
      grow: 2,
      cell: (row) => (
        <Link to="/turnamen/$tid" params={{ tid: String(row.id) }}>
          {row.nama}
        </Link>
      ),
    },
    { id: 'tempat', name: 'Tempat', selector: (row) => row.tempat ?? '', sortable: true },
    { id: 'waktu', name: 'Waktu', selector: (row) => row.waktu ?? '', sortable: true },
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
            to="/turnamen/$tid/edit"
            params={{ tid: String(tournament.id) }}
            className="btn btn-sm btn-info"
            aria-label={`Edit ${tournament.nama}`}
          >
            <Feather name="edit" />
          </Link>
          <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busy}
              aria-busy={deletingId === tournament.id}
              aria-label={`Hapus ${tournament.nama}`}
              title={deletingId === tournament.id ? 'Menghapus…' : undefined}
              onClick={() => onDelete(tournament.id)}
            >
              <Feather name="trash" />
            </button>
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
