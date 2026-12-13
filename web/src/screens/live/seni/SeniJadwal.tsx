import { useParams, useSearch } from '@tanstack/react-router'
import type { SeniJadwalRow } from '@shared/jadwal'
import { DataTable, type TableColumn } from '../../../components/DataTable'
import { useSeniJadwalQuery } from '../../../features/schedules/queries'

export function SeniJadwal() {
  const params = useParams({ strict: false }) as { nomorPool?: string }
  const search = useSearch({ strict: false }) as { pool?: unknown }

  const searchPool = typeof search.pool === 'string' && search.pool.length > 0 ? search.pool : null
  const nomorPool = params.nomorPool ?? searchPool
  const query = useSeniJadwalQuery(nomorPool)
  const page = query.data?.data
  const rows = page?.pertandinganList ?? []

  const columns: TableColumn<SeniJadwalRow>[] = [
    {
      id: 'kategori',
      name: 'Kategori',
      sortable: false,
      selector: (row) => row.kategori,
      cell: (row) => row.kategori,
    },
    {
      id: 'nama',
      name: 'Nama',
      sortable: false,
      selector: (row) => row.pesilat,
      cell: (row) => row.pesilat,
    },
    {
      id: 'kontingen',
      name: 'Kontingen',
      sortable: false,
      selector: (row) => row.kontingen,
      cell: (row) => row.kontingen,
    },
    {
      id: 'nomor_penampil',
      name: 'Nomor Penampil',
      sortable: false,
      selector: (row) => row.nomor_penampil ?? '',
      cell: (row) => row.nomor_penampil,
    },
  ]

  if (query.isError) {
    return (
      <div className="container" id="container">
        <div className="alert alert-danger" role="alert">
          <div className="alert-message">
            {query.error instanceof Error ? query.error.message : 'Gagal memuat jadwal seni.'}
          </div>
          <a className="alert-link" href="/">
            Kembali ke daftar turnamen
          </a>
        </div>
      </div>
    )
  }

  return (
    <div className="container" id="container">
      <div
        id="printed"
        className="printed-container-15"
        style={{ backgroundColor: 'white', marginLeft: '10px' }}
      >
        <div
          className="row"
          style={{
            wordWrap: 'break-word',
            overflowWrap: 'break-word',
            width: '100%',
            marginTop: '10px',
            marginBottom: '30px',
          }}
        >
          <h5 style={{ marginLeft: '30px' }}>
            {page?.nomor_pool ? `Pool ${page.nomor_pool}` : 'Jadwal Seni'}
          </h5>
          <div style={{ fontSize: '10px' }}>
            <DataTable<SeniJadwalRow>
              columns={columns}
              data={rows}
              keyField="id"
              searchable={false}
              showRowsPerPage={false}
              striped={false}
              dense
              paginationPerPage={Math.max(rows.length, 10)}
              noDataText={query.isPending ? 'Memuat…' : 'Tidak ada data.'}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
