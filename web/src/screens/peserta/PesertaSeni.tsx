import { Feather } from '../../components/Feather'
import { Link } from '@tanstack/react-router'
import type { PesertaSeniRow } from '@shared/peserta'
import { DataTable, type TableColumn } from '../../components/DataTable'
import { PesertaListError, PesertaListPending, PesertaListShell } from './PesertaListShell'
import { useTid } from '../../lib/tournament'
import { usePesertaDelete } from './usePesertaDelete'
import { usePesertaSeniQuery } from './queries'

/**
 * `/peserta/seni` — port of `resources/views/peserta/seni.edge`.
 *
 * Same table as the tanding list with the `Kategori` column reading the
 * camelCase `kategoriSeni` relation (legacy `getPesilatSeniList` shape).
 */
export function PesertaSeni() {
  const tid = useTid()
  const query = usePesertaSeniQuery()
  const payload = query.data?.data
  const remove = usePesertaDelete('seni')

  return (
    <PesertaListShell
      title="Peserta Seni"
      cardHeader={
        <>
          <div className="float-end">
            <Link to="/turnamen/$tid/peserta/create/$type" params={{ tid: String(tid), type: 'seni' }} className="btn btn-primary">
              Tambah Pesilat
            </Link>
            <Link to="/turnamen/$tid/peserta/create-group-seni" params={{ tid: String(tid) }} className="btn btn-primary">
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
  const tid = useTid()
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
            to="/turnamen/$tid/peserta/edit/$type/$id"
            params={{ tid: String(tid), type: 'seni', id: String(row.id) }}
            className="btn btn-sm btn-info"
            aria-label={`Edit ${row.nama ?? ''}`}
          >
            <Feather name="edit" />
          </Link>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={() => onDelete(row)}
            aria-label={`Hapus ${row.nama ?? ''}`}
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
      searchPlaceholder="Cari peserta seni…"
      searchText={(row) =>
        `${row.nama ?? ''} ${row.kategoriSeni?.nama ?? ''} ${row.kontingen?.nama ?? ''}`
      }
      noDataText="Belum ada peserta seni."
    />
  )
}
