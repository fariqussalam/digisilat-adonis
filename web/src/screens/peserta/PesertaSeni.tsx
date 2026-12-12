import { Link } from '@tanstack/react-router'
import type { PesertaSeniRow } from '@shared/peserta'
import { DataTable, type TableColumn } from '../../components/DataTable'
import { PesertaListError, PesertaListPending, PesertaListShell } from './PesertaListShell'
import { usePesertaDelete } from './usePesertaDelete'
import { usePesertaSeniQuery, useTournamentRedirect } from './queries'

/**
 * `/peserta/seni` — port of `resources/views/peserta/seni.edge`.
 *
 * Same table as the tanding list with the `Kategori` column reading the
 * camelCase `kategoriSeni` relation (legacy `getPesilatSeniList` shape).
 */
export function PesertaSeni() {
  const query = usePesertaSeniQuery()
  const payload = query.data?.data
  const remove = usePesertaDelete('seni', payload?.tournament?.id)

  useTournamentRedirect(payload?.tournament)

  return (
    <PesertaListShell
      title="Peserta Seni"
      cardHeader={
        <>
          <div className="float-end">
            <Link to="/peserta/create/$type" params={{ type: 'seni' }} className="btn btn-primary">
              Tambah Pesilat
            </Link>
            <Link to="/peserta/create-group-seni" className="btn btn-primary">
              Tambah Pesilat Massal
            </Link>
          </div>
          <h5 className="card-title">Daftar Pesilat Seni</h5>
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
          <PesertaSeniTable rows={payload?.pesilatList ?? []} onDelete={remove.remove} />
        </>
      )}
    </PesertaListShell>
  )
}

interface PesertaSeniTableProps {
  rows: ReadonlyArray<PesertaSeniRow>
  onDelete: (row: PesertaSeniRow) => void
}

function PesertaSeniTable({ rows, onDelete }: PesertaSeniTableProps) {
  const columns: TableColumn<PesertaSeniRow>[] = [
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
      selector: (row) => row.nama ?? '',
      sortable: true,
      cell: (row) => row.nama ?? '',
    },
    {
      id: 'kategori',
      name: 'Kategori',
      width: '20%',
      selector: (row) => row.kategoriSeni?.nama ?? '',
      sortable: true,
      cell: (row) => row.kategoriSeni?.nama ?? '',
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
            to="/peserta/edit/$type/$id"
            params={{ type: 'seni', id: String(row.id) }}
            className="btn btn-sm btn-info"
            aria-label={`Edit ${row.nama ?? ''}`}
          >
            <i className="fas fa-edit" />
          </Link>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={() => onDelete(row)}
            aria-label={`Hapus ${row.nama ?? ''}`}
          >
            <i className="fas fa-trash" />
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
      searchPlaceholder="Cari peserta seni…"
      searchText={(row) =>
        `${row.nama ?? ''} ${row.kategoriSeni?.nama ?? ''} ${row.kontingen?.nama ?? ''}`
      }
      noDataText="Belum ada peserta seni."
    />
  )
}
