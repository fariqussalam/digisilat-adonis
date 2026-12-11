import { Fragment } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import {
  REKAP_MEDALI_SCREEN_PATH,
  REKAP_MEDALI_SENI_SCREEN_PATH,
  rekapMedaliResponseSchema,
  type RekapMedaliKelas,
  type RekapMedaliRow,
} from '@shared/jadwal'
import { fetchScreen } from '../../api'
import {
  NoTournamentNotice,
  ScreenError,
  ScreenLoading,
  isNoTournamentError,
} from '../jadwal/controls'

/**
 * `/pertandingan/rekap-medali` and `/pertandingan/rekap-medali-seni`.
 *
 * The medali page is a plain `table table-bordered` with two header rows
 * (`rowspan`/`colspan`) that the legacy UI never passed to DataTables, so no
 * RDT here. A missing per-class counter renders as an empty cell, matching the
 * Edge template's bare-undefined output (port spec §8.2 item 5); the totals are
 * real numbers and print `0`.
 *
 * The seni variant is the documented 501 (plan §6 #6): the legacy route rendered
 * a view that never existed and the domain has no seni medal aggregation. The
 * screen shows that state explicitly instead of inventing a ranking.
 */
export function RekapMedali() {
  const { pathname } = useLocation()
  return pathname.includes('rekap-medali-seni') ? <RekapMedaliSeni /> : <RekapMedaliTanding />
}

function RekapMedaliTanding() {
  const query = useQuery({
    queryKey: ['rekap-medali'],
    queryFn: ({ signal }) =>
      fetchScreen(REKAP_MEDALI_SCREEN_PATH, rekapMedaliResponseSchema, { signal }),
  })

  const data = query.data?.data

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-2 d-none d-sm-block">
          <h3>Rekap Medali</h3>
        </div>
      </div>
      <div className="row mb-1 pb-2">
        <div className="col-12">
          <div className="card">
            <div className="card-body">
              {query.isPending ? (
                <ScreenLoading />
              ) : query.isError ? (
                isNoTournamentError(query.error) ? (
                  <NoTournamentNotice />
                ) : (
                  /*
                   * The seeded fixture is a known legacy 500: a medal is
                   * attributed to a kontingen of the deleted tournament. The API
                   * surfaces it as `500 INTERNAL`, like the frozen app did.
                   */
                  <ScreenError
                    message={
                      query.error instanceof Error ? query.error.message : 'Kesalahan tidak diketahui.'
                    }
                    onRetry={() => void query.refetch()}
                    retrying={query.isFetching}
                  />
                )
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

function RekapMedaliSeni() {
  const query = useQuery({
    queryKey: ['rekap-medali-seni'],
    // The endpoint answers the documented 501; the error message is the copy.
    queryFn: ({ signal }) =>
      fetchScreen(REKAP_MEDALI_SENI_SCREEN_PATH, rekapMedaliResponseSchema, { signal }),
    retry: false,
  })

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-2 d-none d-sm-block">
          <h3>Rekap Medali Seni</h3>
        </div>
      </div>
      <div className="row mb-1 pb-2">
        <div className="col-12">
          <div className="card">
            <div className="card-body">
              {query.isPending ? (
                <ScreenLoading />
              ) : isNoTournamentError(query.error) ? (
                <NoTournamentNotice />
              ) : (
                <div className="alert alert-warning mb-0" role="alert">
                  <div className="alert-message">
                    {query.error instanceof Error
                      ? query.error.message
                      : 'Rekap medali seni belum tersedia pada aplikasi lama.'}{' '}
                    <a href="/pertandingan/jadwal/seni">Kembali ke jadwal seni</a>.
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
