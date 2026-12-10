import { useQuery } from '@tanstack/react-query'
import { tournamentListResponseSchema } from '@shared/tournament'
import { TOURNAMENTS_ENDPOINT, fetchScreen } from '../api'

/**
 * Phase 1 pilot screen: the legacy tournament list, read-only.
 *
 * Visual contract is the legacy Bootstrap markup (`container-fluid`, `card`,
 * `table table-striped table-bordered`) from
 * `resources/views/tournament/index.edge`; the stylesheet is the legacy
 * `/css/app.css` linked from `index.html`.
 */
export function TournamentList() {
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['tournaments'],
    queryFn: ({ signal }) =>
      fetchScreen(TOURNAMENTS_ENDPOINT, tournamentListResponseSchema, { signal }),
  })

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Turnamen</h3>
        </div>
      </div>
      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-header">
              <h5 className="card-title">Daftar Turnamen</h5>
            </div>
            <div className="card-body">
              <TournamentListBody
                tournaments={data?.data.tournaments}
                isPending={isPending}
                isError={isError}
                isFetching={isFetching}
                onRetry={() => void refetch()}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

interface TournamentListBodyProps {
  tournaments: ReadonlyArray<{
    id: number
    nama: string
    tempat: string | null
    waktu: string | null
    is_active: number
  }> | undefined
  isPending: boolean
  isError: boolean
  isFetching: boolean
  onRetry: () => void
}

function TournamentListBody({
  tournaments,
  isPending,
  isError,
  isFetching,
  onRetry,
}: TournamentListBodyProps) {
  if (isPending) {
    return <p className="mb-0">Memuat…</p>
  }

  if (isError) {
    return (
      <div className="alert alert-danger mb-0" role="alert">
        <div className="mb-2">Gagal memuat data.</div>
        <button
          type="button"
          className="btn btn-sm btn-danger"
          onClick={onRetry}
          disabled={isFetching}
        >
          {isFetching ? 'Memuat…' : 'Coba lagi'}
        </button>
      </div>
    )
  }

  if (!tournaments || tournaments.length === 0) {
    return <p className="mb-0">Belum ada turnamen.</p>
  }

  return (
    <table className="table table-striped table-bordered">
      <thead>
        <tr>
          <th style={{ width: '5%' }}>No</th>
          <th>Nama</th>
          <th>Tempat</th>
          <th>Waktu</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {tournaments.map((tournament, index) => (
          <tr key={tournament.id}>
            <td>{index + 1}</td>
            <td>{tournament.nama}</td>
            <td>{tournament.tempat ?? ''}</td>
            <td>{tournament.waktu ?? ''}</td>
            <td>
              {tournament.is_active === 1 ? (
                <span className="badge bg-success">Aktif</span>
              ) : (
                <span className="badge bg-secondary">Tidak</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
