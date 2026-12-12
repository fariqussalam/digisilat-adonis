/**
 * `/turnamen/:tid/tanding/gelanggang/:nomor` — the gelanggang operator page.
 *
 * Port of `resources/views/tanding/admin.edge` + the operator half of
 * `public/js/digisilat-admin.js` (spec §3.1):
 * - schedule `DataTable` with the legacy columns and Mulai/Hentikan button;
 * - "Pertandingan Berjalan" card + halaman links (new tab);
 * - winner announcement modal (shared with dewan);
 * - a realtime v2 connection bound to the same match the legacy page joined
 *   (`role:'admin'`). v1 only used it to fan a `refresh-pertandingan` out after
 *   a successful POST; v2 broadcasts every mutation from the server itself, so
 *   there is nothing to emit — the connection is kept so token/socket/ack
 *   failures surface inline instead of disappearing.
 */
import { useEffect, useState } from 'react'
import { useParams } from '@tanstack/react-router'
import type { TandingScheduleRow } from '@shared/live'
import { DataTable, type TableColumn } from '../../../components/DataTable'
import {
  useMatchStartStop,
  useTandingGelanggangScreen,
} from '../../../lib/live'
import { useLiveMatch } from '../../../lib/live/v2'
import { apiBase, pageBase, useTid } from '../../../lib/tournament'
import { isActionable, kelasNama, pesertaLabel } from './helpers'
import { LiveErrorAlert } from './LiveErrorAlert'
import { PengumumanPemenangModal } from './PengumumanPemenangModal'

export function TandingAdmin() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomor = params.nomor ?? ''
  const tid = useTid()
  const screen = useTandingGelanggangScreen(nomor)
  const data = screen.data?.data
  const startStopUrl = `${apiBase(tid)}/live/tanding/start-stop`

  const [announcementId, setAnnouncementId] = useState<number | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const matchId = data?.pertandinganAktif?.id ?? data?.pertandinganList.find(isActionable)?.id ?? null
  const { state, error: liveError, clearError: clearLiveError } = useLiveMatch<{ pemenang?: string }>({
    type: 'tanding', matchId, role: 'admin', enabled: matchId !== null,
  })
  const { refetch } = screen
  useEffect(() => {
    if (state?.matchId !== data?.pertandinganAktif?.id) return
    if (state?.payload?.pemenang === 'MERAH' || state?.payload?.pemenang === 'BIRU') void refetch()
  }, [state, data?.pertandinganAktif?.id, refetch])

  const startStop = useMatchStartStop({
    onDone: () => {
      void screen.refetch()
    },
  })

  const handleStartStop = async (row: TandingScheduleRow) => {
    setActionError(null)
    setBusyId(row.id)
    try {
      await startStop({
        id: row.id,
        nomorGelanggang: nomor,
        // Hentikan posts BELUM_DIMULAI; Mulai posts no status at all.
        status: row.status.name === 'BERJALAN' ? 'BELUM_DIMULAI' : undefined,
      })
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Gagal memproses pertandingan.')
    } finally {
      setBusyId(null)
    }
  }

  if (screen.isPending) {
    return (
      <div className="container-fluid p-0">
        <p className="mb-0">Memuat…</p>
      </div>
    )
  }

  if (screen.isError || !data) {
    return (
      <div className="container-fluid p-0">
        <div className="alert alert-danger" role="alert">
          <div className="alert-message">
            Gagal memuat gelanggang.{' '}
            <button
              type="button"
              className="btn btn-sm btn-link p-0 align-baseline"
              onClick={() => void screen.refetch()}
              disabled={screen.isFetching}
            >
              {screen.isFetching ? 'Memuat…' : 'Coba lagi'}
            </button>
          </div>
          {screen.error instanceof Error ? (
            <div className="small mt-1">{screen.error.message}</div>
          ) : null}
        </div>
      </div>
    )
  }

  const aktif = data.pertandinganAktif

  const columns: TableColumn<TandingScheduleRow>[] = [
    {
      id: 'nomor_partai',
      name: 'No Partai',
      width: '120px',
      sortable: false,
      selector: (row) => row.nomor_partai ?? '-',
      cell: (row) => row.nomor_partai ?? '-',
    },
    {
      id: 'kelas',
      name: 'Kelas',
      sortable: false,
      selector: (row) => kelasNama(row),
      cell: (row) => kelasNama(row),
    },
    {
      id: 'merah',
      name: 'Sudut Merah',
      sortable: false,
      selector: (row) => pesertaLabel(row.merah),
      cell: (row) => pesertaLabel(row.merah),
    },
    {
      id: 'biru',
      name: 'Sudut Biru',
      sortable: false,
      selector: (row) => pesertaLabel(row.biru),
      cell: (row) => pesertaLabel(row.biru),
    },
    {
      id: 'aksi',
      name: '',
      sortable: false,
      width: '210px',
      cell: (row) => {
        if (row.status.name === 'BELUM_DIMULAI') {
          return (
            <button
              type="button"
              className="btn btn-sm btn-info js-gelanggang__mulai-pertandingan"
              data-url={startStopUrl}
              data-id={row.id}
              data-aktif={aktif?.id ?? ''}
              data-type="tanding"
              data-nomor-gelanggang={nomor}
              disabled={busyId !== null}
              onClick={() => void handleStartStop(row)}
            >
              {busyId === row.id ? 'Memproses…' : 'Mulai'}
            </button>
          )
        }
        if (row.status.name === 'BERJALAN') {
          return (
            <button
              type="button"
              className="btn btn-sm btn-danger js-gelanggang__mulai-pertandingan"
              data-url={startStopUrl}
              data-id={row.id}
              data-aktif={aktif?.id ?? ''}
              data-type="tanding"
              data-nomor-gelanggang={nomor}
              data-status="BELUM_DIMULAI"
              disabled={busyId !== null}
              onClick={() => void handleStartStop(row)}
            >
              {busyId === row.id ? 'Memproses…' : 'Hentikan Pertandingan'}
            </button>
          )
        }
        return <button className="btn btn-sm btn-warning" onClick={() => setAnnouncementId(row.id)}>
          Koreksi Pemenang
        </button>
      },
    },
  ]

  return (
    <div className="container-fluid p-0">
      <div className="row mb-2 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Gelanggang {data.nomor_gelanggang}</h3>
          <a href={`${pageBase(tid)}/pertandingan/jadwal/tanding`}>Kembali Ke Jadwal</a>
        </div>
      </div>

      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-header">
              <h5 className="card-title">Jadwal Gelanggang</h5>
            </div>
            <div className="card-body">
              <LiveErrorAlert error={liveError} onDismiss={clearLiveError} />
              {actionError ? (
                <div className="alert alert-danger" role="alert">
                  {actionError}
                </div>
              ) : null}
              <DataTable
                columns={columns}
                data={[...data.pertandinganList]}
                keyField="id"
                searchPlaceholder="Cari pertandingan…"
                // Legacy DataTables config: ordering:false, lengthChange:false,
                // page length default 10.
                paginationPerPage={10}
                showRowsPerPage={false}
                searchText={(row) =>
                  [row.nomor_partai ?? '', kelasNama(row), pesertaLabel(row.merah), pesertaLabel(row.biru)].join(
                    ' ',
                  )
                }
                noDataText="Belum ada pertandingan."
              />
            </div>
          </div>
        </div>
      </div>

      {aktif ? (
        <div className="row">
          <div className="col-12">
            <div className="card">
              <div className="card-body">
                <h4>Pertandingan Berjalan</h4>
                <table className="table table-striped" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>No Partai</th>
                      <th>Kelas</th>
                      <th>Sudut Merah</th>
                      <th>Sudut Biru</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{aktif.nomor_partai ?? '-'}</td>
                      <td>{kelasNama(aktif)}</td>
                      <td>{pesertaLabel(aktif.merah)}</td>
                      <td>{pesertaLabel(aktif.biru)}</td>
                    </tr>
                  </tbody>
                </table>
                <button
                  type="button"
                  className="btn btn-success js-gelanggang__pengumuman-pemenang"
                  data-pertandingan={aktif.id}
                  data-url={`${apiBase(tid)}/live/tanding/announce`}
                  onClick={() => setAnnouncementId(aktif.id)}
                >
                  Pengumuman Pemenang
                </button>
                <table className="table table-striped" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Halaman</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.halaman.map((halaman) => (
                      <tr key={halaman.slug}>
                        <td>
                          <a
                            target="_blank"
                            rel="noreferrer"
                            href={`${pageBase(tid)}/tanding/gelanggang/${encodeURIComponent(data.nomor_gelanggang)}/${halaman.slug}`}
                          >
                            {halaman.label}
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {announcementId !== null ? (
        <PengumumanPemenangModal
          pertandinganId={announcementId}
          open
          onClose={() => { setAnnouncementId(null); void screen.refetch() }}
        />
      ) : null}
    </div>
  )
}
