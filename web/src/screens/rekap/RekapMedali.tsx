import { Fragment } from 'react'
import { useLocation } from '@tanstack/react-router'
import type { RekapMedaliKelas, RekapMedaliRow } from '@shared/jadwal'
import {
  useRekapMedaliQuery,
} from '../../features/recaps/queries'
import { ScreenError, ScreenLoading } from '../jadwal/controls'

export function RekapMedali() {
  const { pathname } = useLocation()
  const seni = pathname.endsWith('/rekap-medali-seni')
  const query = useRekapMedaliQuery(seni)
  const data = query.data?.data

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-2 d-none d-sm-block">
          <button type="button" className="btn btn-info float-end d-print-none" onClick={() => window.print()}>Cetak Rekap</button>
          <h3>Rekap Medali{seni ? ' Seni' : ''}</h3>
        </div>
      </div>
      <div className="row mb-1 pb-2">
        <div className="col-12">
          <div className="card">
            <div className="card-body">
              {data && data.pending.length > 0 && (
                <p className="alert alert-warning" role="alert">Peringkat seri belum ditentukan untuk {data.pending.join(', ')}. Jumlah medali sementara.</p>
              )}
              {query.isPending ? (
                <ScreenLoading />
              ) : query.isError ? (
                /*
                 * Known bug, kept on purpose: the seeded fixture attributes a medal
                 * to a kontingen outside the tournament, and the API answers 500.
                 */
                <ScreenError
                  message={
                    query.error instanceof Error ? query.error.message : 'Kesalahan tidak diketahui.'
                  }
                  onRetry={() => void query.refetch()}
                  retrying={query.isFetching}
                />
              ) : data ? (
                <RekapMedaliTable
                  kelasList={data.kelasList}
                  kontingenList={data.kontingenList}
                  rekapList={data.rekapList}
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

interface RekapMedaliTableProps {
  kelasList: RekapMedaliKelas[]
  kontingenList: ReadonlyArray<{ id: number; nama: string }>
  rekapList: Record<string, RekapMedaliRow>
}

function RekapMedaliTable({ kelasList, kontingenList, rekapList }: RekapMedaliTableProps) {
  return (
    <table className="table table-bordered">
      <thead>
        <tr>
          <th rowSpan={2} style={{ width: '3%' }}>
            No
          </th>
          <th rowSpan={2} style={{ width: '5%' }}>
            Kontingen
          </th>
          {kelasList.map((kelas) => (
            <th key={kelas.kelas_id} colSpan={3} style={{ width: '20%' }}>
              {kelas.nama}
            </th>
          ))}
          <th rowSpan={2} style={{ width: '3%' }}>
            E
          </th>
          <th rowSpan={2} style={{ width: '3%' }}>
            P
          </th>
          <th rowSpan={2} style={{ width: '3%' }}>
            PG
          </th>
          <th rowSpan={2} style={{ width: '3%' }}>
            Total
          </th>
        </tr>
        <tr>
          {kelasList.map((kelas) => (
            <Fragment key={kelas.kelas_id}>
              <th>E</th>
              <th>P</th>
              <th>PG</th>
            </Fragment>
          ))}
        </tr>
      </thead>
      <tbody>
        {kontingenList.map((kontingen, index) => {
          const entry = rekapList[String(kontingen.id)]
          return (
            <tr key={kontingen.id}>
              <td>{index + 1}</td>
              <td>{kontingen.nama}</td>
              {kelasList.map((kelas) => {
                const counts = entry?.jumlahPerKelas[String(kelas.kelas_id)]
                return (
                  <Fragment key={kelas.kelas_id}>
                    <td>{counts?.emas ?? ''}</td>
                    <td>{counts?.perak ?? ''}</td>
                    <td>{counts?.perunggu ?? ''}</td>
                  </Fragment>
                )
              })}
              <td>{entry?.jumlah.emas ?? ''}</td>
              <td>{entry?.jumlah.perak ?? ''}</td>
              <td>{entry?.jumlah.perunggu ?? ''}</td>
              <td>{entry?.jumlah.total ?? ''}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
