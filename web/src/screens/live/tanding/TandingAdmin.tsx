/**
 * `/tanding/gelanggang/:nomor` — the gelanggang operator page.
 *
 * Port of `resources/views/tanding/admin.edge` + the operator half of
 * `public/js/digisilat-admin.js` (spec §3.1):
 * - schedule `DataTable` with the legacy columns and Mulai/Hentikan button;
 * - "Pertandingan Berjalan" card + halaman links (new tab);
 * - winner announcement modal (shared with dewan);
 * - one socket whose only job is `refresh-pertandingan(oldActiveId)` after a
 *   successful POST. This page never listens to match data (spec Q12).
 */
import { useState } from 'react'
import { useParams } from '@tanstack/react-router'
import type { TandingScheduleRow } from '@shared/live'
import { DataTable, type TableColumn } from '../../../components/DataTable'
import {
  emitRefreshPertandingan,
  useMatchStartStop,
  usePertandinganSocket,
  useTandingGelanggangScreen,
} from '../../../lib/live'
import { MULAI_PERTANDINGAN_URL } from '../../../lib/live/mutations'
import { isActionable, kelasNama, pesertaLabel } from './helpers'
import { PengumumanPemenangModal } from './PengumumanPemenangModal'

export function TandingAdmin() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomor = params.nomor ?? ''
  const screen = useTandingGelanggangScreen(nomor)
  const data = screen.data?.data

  const [announcementOpen, setAnnouncementOpen] = useState(false)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  // Legacy joins the room of the **first start button** id and only ever emits
  // `refresh-pertandingan`; no data listener, no `refresh` listener (Q12).
  const firstActionableId = data?.pertandinganList.find(isActionable)?.id ?? null
  const { emit } = usePertandinganSocket({
    type: 'tanding',
    name: 'gelanggang',
    pertandinganId: firstActionableId,
    enabled: screen.isSuccess && firstActionableId !== null,
  })

  const startStop = useMatchStartStop({
    onRefresh: (aktifId) => emitRefreshPertandingan(emit, aktifId),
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
        aktifId: data?.pertandinganAktif?.id ?? null,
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
              data-url={MULAI_PERTANDINGAN_URL}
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
              data-url={MULAI_PERTANDINGAN_URL}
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
        return null
      },
    },
  ]

  return (
    <div className="container-fluid p-0">
      <div className="row mb-2 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Gelanggang {data.nomor_gelanggang}</h3>
          <a href="/pertandingan/jadwal/tanding">Kembali Ke Jadwal</a>
        </div>
      </div>

      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-header">
              <h5 className="card-title">Jadwal Gelanggang</h5>
            </div>
            <div className="card-body">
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
                  data-url="/tanding/pengumuman-pemenang"
                  onClick={() => setAnnouncementOpen(true)}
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
                            href={`/tanding/gelanggang/${encodeURIComponent(data.nomor_gelanggang)}/${halaman.slug}`}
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

      {aktif ? (
        <PengumumanPemenangModal
          pertandinganId={aktif.id}
          currentUrl={data.currentUrl}
          open={announcementOpen}
          onClose={() => setAnnouncementOpen(false)}
        />
      ) : null}
    </div>
  )
}
