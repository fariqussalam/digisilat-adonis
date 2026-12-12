import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  JADWAL_SENI_SCREEN_PATH,
  jadwalSeniResponseSchema,
  type JadwalSeniScreen,
  type SeniMatchRow,
} from '@shared/jadwal'
import { fetchScreen } from '../../api'
import { DataTable, type TableColumn } from '../../components/DataTable'
import {
  useGenerateScheduleMutation,
  useResetSeniPerformersMutation,
  useResetSeniPoolsMutation,
  useUpdateSeniMatchMutation,
  useUpdateSeniSettingsMutation,
} from '../../features/schedules/mutations'
import {
  ActionError,
  LegacyDialog,
  NoTournamentNotice,
  ScreenError,
  ScreenLoading,
  isNoTournamentError,
  orDash,
  queryValue,
  useScheduleAction,
} from './controls'

/** Legacy POST/GET targets (unchanged paths). */
const MULAI_PERTANDINGAN_SENI_URL = '/api/live/seni/start-stop'
const CETAK_SEMUA_URL = '/pertandingan/cetak-jadwal/all-pool'

function useJadwalSeniQuery(kategori: string | null) {
  const url = kategori
    ? `${JADWAL_SENI_SCREEN_PATH}?kategori=${encodeURIComponent(kategori)}`
    : JADWAL_SENI_SCREEN_PATH
  return useQuery({
    queryKey: ['jadwal-seni', kategori],
    queryFn: ({ signal }) => fetchScreen(url, jadwalSeniResponseSchema, { signal }),
  })
}

/** The six printable cells shared by the appearance table and the pool cards. */
function selValue(value: string | null | undefined): string {
  return value ?? ''
}

/** Legacy `.table` cells wrap; RDT truncates unless a column opts in. */
function wrapColumns(columns: TableColumn<SeniMatchRow>[]): void {
  for (const column of columns) column.wrap = true
}

function seniSearch(row: SeniMatchRow): string {
  return [
    row.nomor_pool === null ? '' : String(row.nomor_pool),
    row.kategori?.nama ?? '',
    row.pesilat?.nama ?? '',
    row.kontingen?.nama ?? '',
    row.nomor_penampil ?? '',
    row.status.value,
    row.skor_akhir === null ? '' : String(row.skor_akhir),
  ].join(' ')
}

/**
 * `/pertandingan/jadwal/seni` — port of `resources/views/jadwal/seni.edge`.
 *
 * Main appearance table (`datatables-pertandingan`, ordering disabled) plus one
 * `datatables-kategori` card per pool; the `Atur`/start/stop controls are the
 * same POSTs the legacy jQuery sent. The `Seluruh Kategori` selection bug of the
 * frozen template (it compared the nonexistent `kelas` local, so the default
 * option was never selected) is fixed by comparing `kategori`, as the port spec
 * recommends — the selected value sent to the server is unchanged.
 */
export function JadwalSeni() {
  const [kategori] = useState(() => queryValue('kategori'))
  const query = useJadwalSeniQuery(kategori)
  const tournamentId = query.data?.data.tournament.id
  const action = useScheduleAction(tournamentId)
  const generate = useGenerateScheduleMutation('seni', tournamentId)
  const settings = useUpdateSeniSettingsMutation(tournamentId)
  const matchUpdate = useUpdateSeniMatchMutation(tournamentId)
  const resetPools = useResetSeniPoolsMutation(tournamentId)
  const resetPerformers = useResetSeniPerformersMutation(tournamentId)
  const [aturan, setAturan] = useState<SeniMatchRow | null>(null)
  const [scheduleError, setScheduleError] = useState<string | null>(null)

  const handleGenerate = () => {
    const confirmed = window.confirm(
      'Perhatian\nApabila Jadwal Telah Dibuat Maka Undian Sudah Tidak Bisa Diubah',
    )
    if (!confirmed) return
    setScheduleError(null)
    void generate
      .mutateAsync()
      .catch((error: unknown) =>
        setScheduleError(error instanceof Error ? error.message : 'Gagal membuat jadwal.'),
      )
  }

  const handleSetupPool = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('jumlah_pool')
    setScheduleError(null)
    void settings
      .mutateAsync({ jumlah_pool: Number(value ?? 0) })
      .catch((error: unknown) =>
        setScheduleError(error instanceof Error ? error.message : 'Gagal menyimpan pool.'),
      )
  }

  const submitAturan = (row: SeniMatchRow, values: Record<string, string>) => {
    setScheduleError(null)
    void matchUpdate
      .mutateAsync({
        id: row.id,
        body: {
          nomor_pool:
            values.nomor_pool === '' || values.nomor_pool === undefined
              ? null
              : Number(values.nomor_pool),
          nomor_penampil: values.nomor_penampil || null,
          version: row.version,
        },
      })
      .then(() => setAturan(null))
      .catch((error: unknown) =>
        setScheduleError(error instanceof Error ? error.message : 'Gagal menyimpan partai.'),
      )
  }

  const handleResetPools = () => {
    if (!window.confirm('Yakin ingin mereset pool ?')) return
    setScheduleError(null)
    void resetPools
      .mutateAsync()
      .catch((error: unknown) =>
        setScheduleError(error instanceof Error ? error.message : 'Gagal mereset pool.'),
      )
  }

  const handleResetPerformers = () => {
    if (!window.confirm('Yakin ingin mereset nomor penampil ?')) return
    setScheduleError(null)
    void resetPerformers
      .mutateAsync()
      .catch((error: unknown) =>
        setScheduleError(error instanceof Error ? error.message : 'Gagal mereset nomor penampil.'),
      )
  }

  const startMatch = (row: SeniMatchRow, nomorPool: number) => {
    void action.run(MULAI_PERTANDINGAN_SENI_URL, {
      id: row.id,
      nomor_pool: nomorPool,
    })
  }

  const stopMatch = (row: SeniMatchRow, nomorPool: number) => {
    void action.run(MULAI_PERTANDINGAN_SENI_URL, {
      id: row.id,
      nomor_pool: nomorPool,
      status: 'BELUM_DIMULAI',
    })
  }

  if (query.isPending) {
    return (
      <div className="container-fluid p-0">
        <ScreenLoading />
      </div>
    )
  }

  if (query.isError) {
    return (
      <div className="container-fluid p-0">
        <h3 className="mb-3">Daftar Penampilan</h3>
        {isNoTournamentError(query.error) ? (
          <NoTournamentNotice />
        ) : (
          <ScreenError
            message={query.error instanceof Error ? query.error.message : 'Kesalahan tidak diketahui.'}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        )}
      </div>
    )
  }

  const data: JadwalSeniScreen = query.data.data
  const jumlahPool = data.tournament.jumlah_pool ?? 0
  const selectedKategori = data.kategori ?? 'all'
  const cetakSuffix = `?kategori=${encodeURIComponent(selectedKategori)}`

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3 align-items-center">
        <div className="col-2 d-none d-sm-block">
          <h3>Daftar Penampilan</h3>
        </div>
        {data.tournament.jadwal_seni_generated === 0 ? (
          <div className="col-10 text-right">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleGenerate}
              disabled={generate.isPending}
            >
              {generate.isPending ? 'Membuat…' : 'Buat Jadwal'}
            </button>
          </div>
        ) : null}
      </div>

      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-header">
              <div className="row">
                <div className="col-5">
                  <div style={{ paddingTop: '20px' }}>
                    <form method="get" action="/pertandingan/jadwal/seni">
                      <div className="row">
                        <label className="col-form-label col-sm-3" htmlFor="kategori">
                          Kategori Seni
                        </label>
                        <div className="col-sm-6 pl-0">
                          <select
                            id="kategori"
                            name="kategori"
                            className="form-control"
                            defaultValue={selectedKategori}
                            onChange={(event) => event.currentTarget.form?.requestSubmit()}
                          >
                            <option value="all">Seluruh Kategori</option>
                            {data.kategoriList.map((kategoriRow) => (
                              <option key={kategoriRow.id} value={kategoriRow.id}>
                                {kategoriRow.nama}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </form>
                  </div>
                </div>
              </div>
            </div>
            <div className="card-body">
              <AppearanceTable
                rows={data.pertandinganList}
                busy={action.busy}
                onAtur={(row) => {
                  action.clearError()
                  setAturan(row)
                }}
              />
            </div>
          </div>
        </div>
      </div>

      <ActionError message={scheduleError ?? action.error} />

      <div className="row mb-1 mb-xl-3">
        <div className="col-2 d-none d-sm-block">
          <h3>Jadwal Seni</h3>
        </div>
        <div className="col-10">
          <button
            type="button"
            className="mr-5 ml-1 float-end btn btn-info"
            style={{ marginLeft: '10px' }}
            onClick={handleResetPerformers}
            disabled={resetPerformers.isPending}
          >
            {resetPerformers.isPending ? 'Mereset…' : 'Reset Nomor Penampil'}
          </button>
          <button
            type="button"
            className="float-end btn btn-info"
            onClick={handleResetPools}
            disabled={resetPools.isPending}
          >
            {resetPools.isPending ? 'Mereset…' : 'Reset Pool'}
          </button>
        </div>
      </div>

      {jumlahPool > 0 ? (
        <>
          <div className="row mb-2">
            <div className="col-8">
              <div>
                <h4>Jumlah Pool : {jumlahPool}</h4>
                <a href={`${CETAK_SEMUA_URL}${cetakSuffix}`} className="mb-1 btn btn-sm btn-info">
                  Cetak Jadwal
                </a>
              </div>
            </div>
          </div>
          {Array.from({ length: jumlahPool }, (_, index) => index + 1).map((nomorPool) => (
            <div className="row" key={nomorPool}>
              <div className="col-12">
                <div className="card">
                  <div className="card-header">
                    <h4>Pool {nomorPool}</h4>
                    <a
                      href={`/seni/pool/${nomorPool}`}
                      className="mb-1 btn btn-sm btn-success"
                    >
                      Luncurkan Pool
                    </a>
                  </div>
                  <div className="card-body">
                    <PoolTable
                      rows={data.poolMap[String(nomorPool)] ?? []}
                      busy={action.busy}
                      nomorPool={nomorPool}
                      onStart={startMatch}
                      onStop={stopMatch}
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </>
      ) : (
        <div className="row">
          <div className="col-8">
            <div style={{ paddingTop: '20px' }}>
              <form method="post" onSubmit={handleSetupPool}>
                <h4>Setup Pool</h4>
                <div className="mb-3 row">
                  <label className="col-form-label col-sm-3" htmlFor="jumlah_pool">
                    Tentukan Jumlah Pool
                  </label>
                  <div className="col-sm-3">
                    <select
                      id="jumlah_pool"
                      name="jumlah_pool"
                      className="form-control"
                      defaultValue=""
                    >
                      <option value="" />
                      {[1, 2, 3, 4].map((jumlah) => (
                        <option key={jumlah} value={jumlah}>
                          {jumlah} pool
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-sm-3">
                    <button type="submit" className="btn btn-primary">
                      Buat Pool
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {aturan ? (
        <LegacyDialog
          title="Atur Nomor Pool"
          busy={action.busy}
          error={action.error}
          onCancel={() => {
            action.clearError()
            setAturan(null)
          }}
          onSubmit={(values) => submitAturan(aturan, values)}
        >
          <div className="mb-3">
            <label className="form-label" htmlFor="nomor_penampil">
              Nomor Penampil
            </label>
            <input
              id="nomor_penampil"
              name="nomor_penampil"
              type="text"
              className="form-control"
              defaultValue={aturan.nomor_penampil ?? ''}
              autoFocus
            />
          </div>
          <div className="mb-3">
            <label className="form-label" htmlFor="nomor_pool">
              Nomor Pool
            </label>
            <select
              id="nomor_pool"
              name="nomor_pool"
              className="form-control"
              defaultValue={aturan.nomor_pool ?? ''}
            >
              <option value="">Pilih Nomor Pool</option>
              {Array.from({ length: jumlahPool }, (_, index) => index + 1).map((nomor) => (
                <option key={nomor} value={nomor}>
                  Pool {nomor}
                </option>
              ))}
            </select>
          </div>
        </LegacyDialog>
      ) : null}
    </div>
  )
}

interface AppearanceTableProps {
  rows: SeniMatchRow[]
  busy: boolean
  onAtur: (row: SeniMatchRow) => void
}

/** The main `datatables-pertandingan` appearance table (8 columns). */
function AppearanceTable({ rows, busy, onAtur }: AppearanceTableProps) {
  const columns: TableColumn<SeniMatchRow>[] = [
    {
      id: 'pool',
      name: 'Pool',
      width: '5%',
      sortable: false,
      cell: (row) => orDash(row.nomor_pool),
    },
    {
      id: 'kategori',
      name: 'Kategori',
      width: '120px',
      sortable: false,
      selector: (row) => row.kategori?.nama ?? '',
      cell: (row) => selValue(row.kategori?.nama),
    },
    {
      id: 'nama',
      name: 'Nama',
      sortable: false,
      selector: (row) => row.pesilat?.nama ?? '',
      cell: (row) => selValue(row.pesilat?.nama),
    },
    {
      id: 'kontingen',
      name: 'Kontingen',
      sortable: false,
      selector: (row) => row.kontingen?.nama ?? '',
      cell: (row) => selValue(row.kontingen?.nama),
    },
    {
      id: 'penampil',
      name: <span className="d-inline-block">Nomor Penampil</span>,
      width: '150px',
      sortable: false,
      cell: (row) => orDash(row.nomor_penampil),
    },
    {
      id: 'status',
      name: 'Status',
      sortable: false,
      selector: (row) => row.status.value,
      cell: (row) => row.status.value,
    },
    {
      id: 'nilai',
      name: <span className="d-inline-block">Nilai Akhir</span>,
      width: '110px',
      sortable: false,
      cell: (row) => orDash(row.skor_akhir),
    },
    {
      id: 'aksi',
      name: '',
      sortable: false,
      button: true,
      cell: (row) =>
        row.status.name === 'BELUM_DIMULAI' ? (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy}
            onClick={() => onAtur(row)}
          >
            Atur
          </button>
        ) : (
          '-'
        ),
    },
  ]

  wrapColumns(columns)

  return (
    <DataTable
      columns={columns}
      data={rows}
      keyField="id"
      searchPlaceholder="Cari penampilan…"
      searchText={seniSearch}
      noDataText="Tidak ada data."
    />
  )
}

interface PoolTableProps {
  rows: SeniMatchRow[]
  busy: boolean
  nomorPool: number
  onStart: (row: SeniMatchRow, nomorPool: number) => void
  onStop: (row: SeniMatchRow, nomorPool: number) => void
}

/** One `datatables-kategori` pool card (7 columns including start/stop). */
function PoolTable({ rows, busy, nomorPool, onStart, onStop }: PoolTableProps) {
  const columns: TableColumn<SeniMatchRow>[] = [
    {
      id: 'kategori',
      name: 'Kategori',
      width: '120px',
      sortable: true,
      selector: (row) => row.kategori?.nama ?? '',
      cell: (row) => selValue(row.kategori?.nama),
    },
    {
      id: 'nama',
      name: 'Nama',
      sortable: true,
      selector: (row) => row.pesilat?.nama ?? '',
      cell: (row) => selValue(row.pesilat?.nama),
    },
    {
      id: 'kontingen',
      name: 'Kontingen',
      sortable: true,
      selector: (row) => row.kontingen?.nama ?? '',
      cell: (row) => selValue(row.kontingen?.nama),
    },
    {
      id: 'penampil',
      name: <span className="d-inline-block">Nomor Penampil</span>,
      width: '150px',
      sortable: true,
      selector: (row) => row.nomor_penampil ?? '',
      cell: (row) => orDash(row.nomor_penampil),
    },
    {
      id: 'status',
      name: 'Status',
      sortable: true,
      selector: (row) => row.status.value,
      cell: (row) => row.status.value,
    },
    {
      id: 'nilai',
      name: <span className="d-inline-block">Nilai Akhir</span>,
      width: '110px',
      sortable: true,
      selector: (row) => row.skor_akhir ?? -1,
      cell: (row) => orDash(row.skor_akhir),
    },
    {
      id: 'aksi',
      name: '',
      width: '170px',
      sortable: false,
      button: true,
      cell: (row) => {
        if (row.status.name === 'BELUM_DIMULAI') {
          return (
            <button
              type="button"
              className="btn btn-sm btn-info"
              disabled={busy}
              onClick={() => onStart(row, nomorPool)}
            >
              Mulai
            </button>
          )
        }
        if (row.status.name === 'BERJALAN') {
          return (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busy}
              onClick={() => onStop(row, nomorPool)}
            >
              Hentikan Pertandingan
            </button>
          )
        }
        return null
      },
    },
  ]

  wrapColumns(columns)

  return (
    <DataTable
      columns={columns}
      data={rows}
      keyField="id"
      searchPlaceholder="Cari penampilan…"
      searchText={seniSearch}
      noDataText="Tidak ada data."
    />
  )
}
