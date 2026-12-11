import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import type { SeniScheduleRow } from '@shared/live-seni'
import { DataTable, type TableColumn } from '../../../components/DataTable'
import { useSeniPoolQuery, useSeniSocket, mulaiPertandinganSeni } from './hooks'

/**
 * `/seni/pool/:nomor` — port of `resources/views/seni/admin.edge`.
 *
 * DataTables becomes the shared `DataTable`; the start/stop buttons keep the
 * legacy `.js-gelanggang__mulai-pertandingan-seni` classes and `data-*`
 * attributes (harmless, and useful for a future visual diff). The socket is
 * opened with `type:"seni"` and only emits `refresh-pertandingan` with the
 * **old active id** after a successful POST — the `seni-<id>` room itself
 * never receives score broadcasts (audit 05 §1.3).
 */
export function SeniAdmin() {
  const params = useParams({ strict: false }) as { nomor?: string }
  const nomorPool = params.nomor ?? ''
  const query = useSeniPoolQuery(nomorPool)
  const queryClient = useQueryClient()

  const [busyId, setBusyId] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const data = query.data?.data
  const list = data?.pertandinganList ?? []
  const active = data?.pertandinganAktif ?? null
  const socketPid = list.find((row) => row.status.name === 'BELUM_DIMULAI')?.id ?? active?.id ?? list[0]?.id ?? null

  const { emit } = useSeniSocket({
    tipe: 'seni',
    name: 'gelanggang',
    pertandinganId: socketPid,
    enabled: Boolean(data),
    requestData: false,
  })

  async function handleStartStop(row: SeniScheduleRow, stop: boolean): Promise<void> {
    if (!data) return
    setBusyId(row.id)
    setActionError(null)
    try {
      await mulaiPertandinganSeni({
        id: row.id,
        nomor_pool: nomorPool,
        ...(stop ? { status: 'BELUM_DIMULAI' } : {}),
      })
      // Legacy `digisilat-admin.js:615-637`: fan a refresh out to the old
      // active match room (all room types) before reloading. Here the loader
      // re-runs instead of a hard reload.
      if (active?.id) emit('refresh-pertandingan', active.id)
      await queryClient.invalidateQueries({ queryKey: ['seni', 'pool', nomorPool] })
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Gagal memulai pertandingan.')
    } finally {
      setBusyId(null)
    }
  }

  function actionCell(row: SeniScheduleRow) {
    if (row.status.name === 'BELUM_DIMULAI') {
      return (
        <button
          type="button"
          className="btn btn-sm btn-info js-gelanggang__mulai-pertandingan-seni"
          data-id={row.id}
          data-nomor-pool={nomorPool}
          data-aktif={active?.id ?? ''}
          data-url="/seni/jadwal/mulai-pertandingan"
          disabled={busyId === row.id}
          onClick={() => void handleStartStop(row, false)}
        >
          {busyId === row.id ? 'Memproses…' : 'Mulai'}
        </button>
      )
    }
    if (row.status.name === 'BERJALAN') {
      return (
        <button
          type="button"
          className="btn btn-sm btn-danger js-gelanggang__mulai-pertandingan-seni"
          data-id={row.id}
          data-nomor-pool={nomorPool}
          data-aktif={active?.id ?? ''}
          data-url="/seni/jadwal/mulai-pertandingan"
          data-status="BELUM_DIMULAI"
          disabled={busyId === row.id}
          onClick={() => void handleStartStop(row, true)}
        >
          {busyId === row.id ? 'Memproses…' : 'Hentikan Pertandingan'}
        </button>
      )
    }
    return null
  }

  const columns: TableColumn<SeniScheduleRow>[] = [
    {
      id: 'kategori',
      name: 'Kategori',
      selector: (row) => row.kategori?.nama ?? '',
      cell: (row) => row.kategori?.nama ?? '',
      sortable: true,
      width: '14%',
    },
    {
      id: 'nama',
      name: 'Nama',
      selector: (row) => row.pesilat?.nama ?? '',
      cell: (row) => row.pesilat?.nama ?? '',
      sortable: true,
    },
    {
      id: 'kontingen',
      name: 'Kontingen',
      selector: (row) => row.kontingen?.nama ?? '',
      cell: (row) => row.kontingen?.nama ?? '',
      sortable: true,
    },
    {
      id: 'nomor_penampil',
      name: 'Nomor Penampil',
      selector: (row) => row.nomor_penampil ?? '',
      cell: (row) => (row.nomor_penampil ? row.nomor_penampil : '-'),
      sortable: true,
    },
    {
      id: 'status',
      name: 'Status',
      selector: (row) => row.status.value,
      cell: (row) => row.status.value,
      sortable: true,
    },
    {
      id: 'nilai_akhir',
      name: 'Nilai Akhir',
      selector: (row) => row.skor_akhir ?? '',
      cell: (row) => (row.skor_akhir ? row.skor_akhir : '-'),
      sortable: true,
    },
    {
      id: 'aksi',
      name: '',
      cell: (row) => actionCell(row),
      button: true,
      width: '170px',
    },
  ]

  return (
    <div className="container-fluid p-0">
      <div className="row mb-2 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>Pool {nomorPool}</h3>
          <a href="/pertandingan/jadwal/seni">Kembali Ke Jadwal</a>
        </div>
      </div>

      {query.isError ? (
        <div className="row">
          <div className="col-12">
            <div className="card">
              <div className="card-body">
                <div className="alert alert-danger mb-0" role="alert">
                  {query.error instanceof Error
                    ? query.error.message
                    : 'Gagal memuat jadwal pool.'}{' '}
                  <a href="/tournament" className="alert-link">
                    Kembali ke daftar turnamen
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <div className="row">
          <div className="col-12">
            <div className="alert alert-danger" role="alert">
              {actionError}
            </div>
          </div>
        </div>
      ) : null}

      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-header">
              <h5 className="card-title">Jadwal Pool</h5>
            </div>
            <div className="card-body">
              <DataTable<SeniScheduleRow>
                columns={columns}
                data={list}
                keyField="id"
                searchPlaceholder="Cari kategori / nama / kontingen…"
                searchText={(row) =>
                  [
                    row.kategori?.nama ?? '',
                    row.pesilat?.nama ?? '',
                    row.kontingen?.nama ?? '',
                    row.nomor_penampil ?? '',
                    row.status.value,
                  ].join(' ')
                }
                noDataText={query.isPending ? 'Memuat…' : 'Tidak ada data.'}
              />
            </div>
          </div>
        </div>
      </div>

      {active ? (
        <div className="row">
          <div className="col-12">
            <div className="card">
              <div className="card-body">
                <h4>Pertandingan Berjalan</h4>
                <table className="table table-striped" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th style={{ width: '5%' }}>Kategori</th>
                      <th>Nama</th>
                      <th>Kontingen</th>
                      <th>Nomor Penampil</th>
                      <th>Status</th>
                      <th>Nilai Akhir</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{active.kategori?.nama ?? ''}</td>
                      <td>{active.pesilat?.nama ?? ''}</td>
                      <td>{active.kontingen?.nama ?? ''}</td>
                      <td>{active.nomor_penampil ? active.nomor_penampil : '-'}</td>
                      <td>{active.status.value}</td>
                      <td>{active.skor_akhir ? active.skor_akhir : '-'}</td>
                      <td>{actionCell(active)}</td>
                    </tr>
                  </tbody>
                </table>
                <table className="table table-striped" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Halaman</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.halaman ?? []).map((entry) => (
                      <tr key={entry.name}>
                        <td>
                          <a
                            target="_blank"
                            rel="noreferrer"
                            href={`/seni/pool/${nomorPool}/${entry.name.toLowerCase()}`}
                          >
                            {entry.label}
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
    </div>
  )
}
