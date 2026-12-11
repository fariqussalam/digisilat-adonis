import { useParams, useSearch } from '@tanstack/react-router'
import { useSeniJadwalQuery } from './hooks'

/**
 * Read-only seni pool schedule — the React port of `seni/jadwal.edge`.
 *
 * Two routes share it:
 *
 * - `/pertandingan/lihat-jadwal/pool/:nomorPool` (legacy print view): the pool
 *   number comes from the route param and the table is exactly the legacy
 *   `Kategori | Nama | Kontingen | Nomor Penampil` table;
 * - `/seni/jadwal` (arena layout, no pool segment): pages-jadwal's loader returns
 *   the unfiltered list; `?pool=2` narrows it without adding a React-only route.
 *
 * No socket, no DataTables — the rows are already sorted by the domain builder
 * (category id, then the *string* `nomor_penampil`).
 */
export function SeniJadwal() {
  const params = useParams({ strict: false }) as { nomorPool?: string }
  const search = useSearch({ strict: false }) as { pool?: unknown }

  const searchPool = typeof search.pool === 'string' && search.pool.length > 0 ? search.pool : null
  const nomorPool = params.nomorPool ?? searchPool
  const query = useSeniJadwalQuery(nomorPool)
  const page = query.data?.data

  if (query.isError) {
    return (
      <div className="container" id="container">
        <div className="alert alert-danger" role="alert">
          <div className="alert-message">
            {query.error instanceof Error ? query.error.message : 'Gagal memuat jadwal seni.'}
          </div>
          <a className="alert-link" href="/tournament">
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
          <table
            className="table table-bordered"
            style={{ fontSize: '10px', tableLayout: 'fixed', width: '100%' }}
          >
            <thead>
              <tr className="text-center f-13">
                <th>Kategori</th>
                <th>Nama</th>
                <th>Kontingen</th>
                <th>Nomor Penampil</th>
              </tr>
            </thead>
            <tbody>
              {query.isPending ? (
                <tr className="f-13">
                  <td colSpan={4} className="text-center">
                    Memuat…
                  </td>
                </tr>
              ) : (page?.pertandinganList.length ?? 0) === 0 ? (
                <tr className="f-13">
                  <td colSpan={4} className="text-center">
                    Tidak ada data.
                  </td>
                </tr>
              ) : (
                (page?.pertandinganList ?? []).map((row) => (
                  <tr className="f-13" key={row.id}>
                    <td>{row.kategori}</td>
                    <td>{row.pesilat}</td>
                    <td>{row.kontingen}</td>
                    <td>{row.nomor_penampil}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
