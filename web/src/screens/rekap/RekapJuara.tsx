import { Fragment } from 'react'
import type { JuaraAthlete, RekapJuaraRow } from '@shared/jadwal'
import { useRekapJuaraQuery } from '../../features/recaps/queries'
import { ScreenError, ScreenLoading } from '../jadwal/controls'

export function RekapJuara() {
  const query = useRekapJuaraQuery()

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-2 d-none d-sm-block">
          <button type="button" className="btn btn-info float-end d-print-none" onClick={() => window.print()}>Cetak Rekap</button>
          <h3>Rekap Juara</h3>
        </div>
      </div>
      <div className="row mb-1 pb-2">
        <div className="col-12">
          <div className="card">
            <div className="card-body">
              {query.isPending ? (
                <ScreenLoading />
              ) : query.isError ? (
                <ScreenError
                  message={
                    query.error instanceof Error ? query.error.message : 'Kesalahan tidak diketahui.'
                  }
                  onRetry={() => void query.refetch()}
                  retrying={query.isFetching}
                />
              ) : (
                <RekapJuaraTable rows={query.data.data.juaraList} />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function JuaraCells({ athlete }: { athlete: JuaraAthlete | null }) {
  return (
    <>
      <td>{athlete ? athlete.nama : '-'}</td>
      <td>{athlete ? athlete.kontingen ?? '' : '-'}</td>
    </>
  )
}

function RekapJuaraTable({ rows }: { rows: RekapJuaraRow[] }) {
  return (
    <table className="table table-bordered">
      <thead>
        <tr>
          <th>Kelas</th>
          <th style={{ width: '5%' }}>Juara</th>
          <th>Nama</th>
          <th>Kontingen</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <Fragment key={row.kelas.id}>
            <tr>
              <td rowSpan={4}>{row.kelas.nama}</td>
              <td>1</td>
              <JuaraCells athlete={row.juara1} />
            </tr>
            <tr>
              <td>2</td>
              <JuaraCells athlete={row.juara2} />
            </tr>
            <tr>
              <td>3</td>
              <JuaraCells athlete={row.juara3[0]} />
            </tr>
            <tr>
              <td>3</td>
              <JuaraCells athlete={row.juara3[1]} />
            </tr>
          </Fragment>
        ))}
      </tbody>
    </table>
  )
}
