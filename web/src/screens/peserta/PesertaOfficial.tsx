import { Feather } from '../../components/Feather'
import { Link } from '@tanstack/react-router'
import type { PesertaOfficialRow } from '@shared/peserta'
import { DataTable, type TableColumn } from '../../components/DataTable'
import { PesertaListError, PesertaListPending, PesertaListShell } from './PesertaListShell'
import { useTid } from '../../lib/tournament'
import { usePesertaDelete } from './usePesertaDelete'
import { usePesertaOfficialQuery } from './queries'

/**
 * `/peserta/official` — port of `resources/views/peserta/official.edge`.
 *
 * Official columns keep the legacy order (Nama / Kontingen / Jabatan) and the
 * single `Tambah Official` header action.
 */
export function PesertaOfficial() {
  const tid = useTid()
  const query = usePesertaOfficialQuery()
  const payload = query.data?.data
  const remove = usePesertaDelete('official')

  return (
    <PesertaListShell
      title="Official"
      cardHeader={
        <>
          <Link to="/turnamen/$tid/peserta/create/$type" params={{ tid: String(tid), type: 'official' }} className="btn btn-primary float-end">
            Tambah Official
          </Link>
          <h5 className="card-title">Daftar Official</h5>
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
          <PesertaOfficialTable rows={payload?.officialList ?? []} onDelete={remove.remove} />
        </>
      )}
    </PesertaListShell>
  )
}

interface PesertaOfficialTableProps {
  rows: ReadonlyArray<PesertaOfficialRow>
  onDelete: (row: PesertaOfficialRow) => void
}

function PesertaOfficialTable({ rows, onDelete }: PesertaOfficialTableProps) {
  const tid = useTid()
  const columns: TableColumn<PesertaOfficialRow>[] = [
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
      id: 'kontingen',
      name: 'Kontingen',
      width: '20%',
      selector: (row) => row.kontingen?.nama ?? '',
      sortable: true,
      cell: (row) => row.kontingen?.nama ?? '',
    },
    {
      id: 'jabatan',
      name: 'Jabatan',
      width: '20%',
      selector: (row) => row.jabatan?.nama ?? '',
      sortable: true,
      cell: (row) => row.jabatan?.nama ?? '',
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
            params={{ tid: String(tid), type: 'official', id: String(row.id) }}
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
      searchPlaceholder="Cari official…"
      searchText={(row) =>
        `${row.nama} ${row.kontingen?.nama ?? ''} ${row.jabatan?.nama ?? ''}`
      }
      noDataText="Belum ada official."
    />
  )
}
