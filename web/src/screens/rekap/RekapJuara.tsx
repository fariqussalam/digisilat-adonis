import { Fragment } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  REKAP_JUARA_SCREEN_PATH,
  rekapJuaraResponseSchema,
  type JuaraAthlete,
  type RekapJuaraRow,
} from '@shared/jadwal'
import { fetchScreen } from '../../api'
import {
  NoTournamentNotice,
  ScreenError,
  ScreenLoading,
  isNoTournamentError,
} from '../jadwal/controls'

/**
 * `/pertandingan/rekap-juara` — port of `resources/views/rekap/rekap-juara.edge`.
 *
 * A plain `table table-bordered` (the legacy page never initialised DataTables)
 * with one four-row block per class: the class name uses `rowspan="4"` and the
 * juara rows print `1`, `2`, `3`, `3`. Missing winners render `-` in both cells,
 * exactly like the template. Order is the domain's `getKelasList` insertion
 * order (the legacy `_.sortBy` never sorted).
 */
export function RekapJuara() {
  const query = useQuery({
    queryKey: ['rekap-juara'],
    queryFn: ({ signal }) => fetchScreen(REKAP_JUARA_SCREEN_PATH, rekapJuaraResponseSchema, { signal }),
  })

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-2 d-none d-sm-block">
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
                isNoTournamentError(query.error) ? (
                  <NoTournamentNotice />
                ) : (
                  <ScreenError
                    message={
                      query.error instanceof Error ? query.error.message : 'Kesalahan tidak diketahui.'
                    }
                    onRetry={() => void query.refetch()}
                    retrying={query.isFetching}
                  />
                )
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

/** `Juara` cell pair: `-`/`-` when the entry is missing. */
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
