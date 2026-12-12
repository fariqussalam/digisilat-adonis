import { Feather } from '../../components/Feather'
import { Link } from '@tanstack/react-router'
import type { PesertaTandingRow } from '@shared/peserta'
import { DataTable, type TableColumn } from '../../components/DataTable'
import { PesertaListError, PesertaListPending, PesertaListShell } from './PesertaListShell'
import { useTid } from '../../lib/tournament'
import { usePesertaDelete } from './usePesertaDelete'
import { usePesertaTandingQuery } from './queries'

/**
 * `/peserta/tanding` — port of `resources/views/peserta/tanding.edge`.
 *
 * Card/header markup is unchanged; the DataTables widget is replaced by the
 * shared `DataTable` (legacy columns: No / Nama / Kelas / Kontingen / actions).
 * Delete keeps the frozen POST route and the vex confirm copy.
 */
export function PesertaTanding() {
  const tid = useTid()
  const query = usePesertaTandingQuery()
  const payload = query.data?.data
  const remove = usePesertaDelete('tanding')

  return (
    <PesertaListShell
      title="Peserta"
      cardHeader={
        <>
          <div className="float-end">
            <Link to="/turnamen/$tid/peserta/create/$type" params={{ tid: String(tid), type: 'tanding' }} className="btn btn-primary">
              Tambah Pesilat
            </Link>
            <Link to="/turnamen/$tid/peserta/create-group/$type" params={{ tid: String(tid), type: 'tanding' }} className="btn btn-primary">
              Tambah Pesilat Massal
            </Link>
          </div>
          <h5 className="card-title">Daftar Pesilat Tanding</h5>
        </>
      }
    >
      {query.isPending ? (
        <PesertaListPending />
      ) : query.isError ? (
        <PesertaListError
          message={query.error instanceof Error ? query.error.message : undefined}
          onRetry={() => void query.refetch()}
          isFetching={query.isFetching}
        />
      ) : (
        <>
          {remove.error ? (
            <div className="alert alert-danger" role="alert">
              {remove.error}
            </div>
          ) : null}
          <PesertaTandingTable rows={payload?.pesilatList ?? []} onDelete={remove.remove} />
        </>
      )}
    </PesertaListShell>
  )
}

interface PesertaTandingTableProps {
  rows: ReadonlyArray<PesertaTandingRow>
  onDelete: (row: PesertaTandingRow) => void
}

function PesertaTandingTable({ rows, onDelete }: PesertaTandingTableProps) {
  const tid = useTid()
  const columns: TableColumn<PesertaTandingRow>[] = [
    {
      id: 'no',
      name: 'No',
      width: '5%',
      sortable: false,
      selector: (_row, index) => (index ?? 0) + 1,
      cell: (_row, index) => (index ?? 0) + 1,
    },
    { id: 'nama', name: 'Nama', width: '40%', selector: (row) => row.nama, sortable: true },
    {
      id: 'kelas',
      name: 'Kelas',
      width: '20%',
      selector: (row) => row.kelas?.nama ?? '',
      sortable: true,
      cell: (row) => row.kelas?.nama ?? '',
    },
    {
      id: 'kontingen',
      name: 'Kontingen',
      width: '20%',
      selector: (row) => row.kontingen?.nama ?? '',
      sortable: true,
      cell: (row) => row.kontingen?.nama ?? '',
    },
    {
      id: 'aksi',
      name: '',
      width: '15%',
      sortable: false,
      cell: (row) => (
        <div className="d-flex gap-1">
          <Link
            to="/turnamen/$tid/peserta/edit/$type/$id"
            params={{ tid: String(tid), type: 'tanding', id: String(row.id) }}
            className="btn btn-sm btn-info"
            aria-label={`Edit ${row.nama}`}
          >
            <Feather name="edit" />
          </Link>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={() => onDelete(row)}
            aria-label={`Hapus ${row.nama}`}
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
      data={[...rows]}
      keyField="id"
      className="table-full-width"
      searchPlaceholder="Cari peserta…"
      searchText={(row) =>
        `${row.nama} ${row.kelas?.nama ?? ''} ${row.kontingen?.nama ?? ''}`
      }
      noDataText="Belum ada peserta."
    />
  )
}
