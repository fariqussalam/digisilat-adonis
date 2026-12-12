import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  JADWAL_TANDING_SCREEN_PATH,
  jadwalTandingResponseSchema,
  type JadwalTandingScreen,
  type TandingMatchRow,
  type TandingPeserta,
} from '@shared/jadwal'
import { fetchScreen } from '../../api'
import { DataTable, type TableColumn } from '../../components/DataTable'
import {
  useGenerateScheduleMutation,
  useResetTandingScheduleMutation,
  useUpdateTandingMatchMutation,
  useUpdateTandingSettingsMutation,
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

/** Legacy start/stop target (Phase 6 realtime/live action, unchanged). */
const MULAI_PERTANDINGAN_URL = '/api/live/tanding/start-stop'
const CETAK_SEMUA_URL = '/pertandingan/cetak-jadwal-tanding/all'
const CETAK_GELANGGANG_URL = '/pertandingan/cetak-jadwal-gelanggang'

function useJadwalTandingQuery(kelas: string | null) {
  const url = kelas
    ? `${JADWAL_TANDING_SCREEN_PATH}?kelas=${encodeURIComponent(kelas)}`
    : JADWAL_TANDING_SCREEN_PATH
  return useQuery({
    queryKey: ['jadwal-tanding', kelas],
    queryFn: ({ signal }) => fetchScreen(url, jadwalTandingResponseSchema, { signal }),
  })
}

/** `sudut` cell: real athlete, `BYE` for the bye sentinel/null (legacy copy). */
function PesertaCell({ peserta }: { peserta: TandingPeserta }) {
  if (peserta === null || 'isBye' in peserta) return <>BYE</>
  return (
    <>
      {peserta.nama} ({peserta.kontingen?.nama ?? ''})
    </>
  )
}

function pesertaSearch(peserta: TandingPeserta): string {
  if (peserta === null || 'isBye' in peserta) return 'BYE'
  return `${peserta.nama} ${peserta.kontingen?.nama ?? ''}`
}

/**
 * The legacy `.table` cells wrap text; RDT truncates with an ellipsis unless a
 * column opts into wrapping. Every schedule column does (headers included).
 */
function wrapColumns(columns: TableColumn<TandingMatchRow>[]): void {
  for (const column of columns) column.wrap = true
}

function rowSearch(row: TandingMatchRow): string {
  return [
    row.nomor_partai ?? '',
    row.nomor_gelanggang === null ? '' : String(row.nomor_gelanggang),
    row.kelas?.nama ?? '',
    pesertaSearch(row.merah),
    pesertaSearch(row.biru),
    row.jenis,
    row.status.value,
    row.pemenang ?? '',
    row.alasan_kemenangan ?? '',
  ].join(' ')
}

/**
 * `/pertandingan/jadwal/tanding` — port of `resources/views/jadwal/tanding.edge`.
 *
 * Two table families, exactly the legacy columns and order:
 * - one card per ronde with a `.datatables-pertandingan` (ordering disabled,
 *   rows only when both corners are resolved),
 * - one card per gelanggang with a `.datatables-kategori` (a null corner prints
 *   `BYE`) and the start/stop match button.
 *
 * The DataTables widget is replaced by the shared `DataTable`; the vex "Atur"
 * dialog and the `$.ajax` start/stop calls become `LegacyDialog` +
 * `postLegacyJson`. The bracket preview (`.js-bracket-info-wrapper`,
 * `jquery.bracket`) is intentionally **not** ported here: the React bracket is
 * the shared `web/src/components/bracket/**` component owned by the undian
 * workstream (docs/REACT_FULL_MIGRATION.md §Workstreams). Every server-side
 * action below is unchanged.
 */
export function JadwalTanding() {
  const [kelas] = useState(() => queryValue('kelas'))
  const query = useJadwalTandingQuery(kelas)
  const tournamentId = query.data?.data.tournament.id
  const action = useScheduleAction(tournamentId)
  const generate = useGenerateScheduleMutation('tanding', tournamentId)
  const settings = useUpdateTandingSettingsMutation(tournamentId)
  const matchUpdate = useUpdateTandingMatchMutation(tournamentId)
  const reset = useResetTandingScheduleMutation(tournamentId)
  const [aturan, setAturan] = useState<TandingMatchRow | null>(null)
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

  const handleSetupGelanggang = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('jumlah_gelanggang')
    setScheduleError(null)
    void settings
      .mutateAsync({ jumlah_gelanggang: Number(value ?? 0) })
      .catch((error: unknown) =>
        setScheduleError(error instanceof Error ? error.message : 'Gagal menyimpan gelanggang.'),
      )
  }

  const handleReset = () => {
    if (!window.confirm('Yakin ingin mereset jadwal gelanggang ?')) return
    setScheduleError(null)
    void reset
      .mutateAsync()
      .catch((error: unknown) =>
        setScheduleError(error instanceof Error ? error.message : 'Gagal mereset jadwal.'),
      )
  }

  const submitAturan = (row: TandingMatchRow, values: Record<string, string>) => {
    setScheduleError(null)
    void matchUpdate
      .mutateAsync({
        id: row.id,
        body: {
          nomor_gelanggang:
            values.nomor_gelanggang === '' || values.nomor_gelanggang === undefined
              ? null
              : Number(values.nomor_gelanggang),
          nomor_partai: values.nomor_partai || null,
          version: row.version,
        },
      })
      .then(() => setAturan(null))
      .catch((error: unknown) =>
        setScheduleError(error instanceof Error ? error.message : 'Gagal menyimpan partai.'),
      )
  }

  const startMatch = (row: TandingMatchRow, nomorGelanggang: number) => {
    // Legacy sent no `status` for Mulai; `BELUM_DIMULAI` stops a running match.
    void action.run(MULAI_PERTANDINGAN_URL, {
      id: row.id,
      nomor_gelanggang: nomorGelanggang,
    })
  }

  const stopMatch = (row: TandingMatchRow, nomorGelanggang: number) => {
    void action.run(MULAI_PERTANDINGAN_URL, {
      id: row.id,
      nomor_gelanggang: nomorGelanggang,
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
        <h3 className="mb-3">Daftar Pertandingan</h3>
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

  const data: JadwalTandingScreen = query.data.data
  const jumlahGelanggang = data.tournament.jumlah_gelanggang ?? 0
  const selectedKelas = data.kelas ?? 'all'
  const cetakSuffix = `?kelas=${encodeURIComponent(selectedKelas)}`

  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3 align-items-center">
        <div className="col-2 d-none d-sm-block">
          <h3>Daftar Pertandingan</h3>
        </div>
        {data.tournament.jadwal_generated === 0 ? (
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

      <div className="row mb-1 pb-2">
        <div className="col-5">
          <form method="get" action="/pertandingan/jadwal/tanding">
            <div className="row">
              <label className="col-form-label col-sm-2" htmlFor="kelas">
                Kelas
              </label>
              <div className="col-sm-4 pl-0">
                {/* select2 → native select; `js-auto-submit` → requestSubmit on change. */}
                <select
                  id="kelas"
                  name="kelas"
                  className="form-control"
                  defaultValue={selectedKelas}
                  onChange={(event) => event.currentTarget.form?.requestSubmit()}
                >
                  <option value="all">Seluruh Kelas</option>
                  {data.kelasList.map((kelasRow) => (
                    <option key={kelasRow.id} value={kelasRow.id}>
                      {kelasRow.nama}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </form>
        </div>
      </div>

      <ActionError message={scheduleError ?? action.error} />

      <div className="row">
        <div className="col-12">
          {data.rondePertandinganList.map((ronde) => (
            <div className="card" key={ronde.ronde}>
              <div className="card-header">
                <h4>Ronde {ronde.ronde}</h4>
              </div>
              <div className="card-body">
                <RoundTable
                  rows={ronde.pertandinganList}
                  busy={action.busy}
                  onAtur={(row) => {
                    action.clearError()
                    setAturan(row)
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="row mb-1 mb-xl-3">
        <div className="col-2 d-none d-sm-block">
          <h3>Jadwal Tanding</h3>
        </div>
        <div className="col-10">
          <button
            type="button"
            className="float-end btn btn-info"
            onClick={handleReset}
            disabled={reset.isPending}
          >
            {reset.isPending ? 'Mereset…' : 'Reset Gelanggang'}
          </button>
        </div>
      </div>

      {jumlahGelanggang > 0 ? (
        <VenueSection
          data={data}
          busy={action.busy}
          onStart={startMatch}
          onStop={stopMatch}
          cetakSuffix={cetakSuffix}
        />
      ) : (
        <div className="row">
          <div className="col-8">
            <div style={{ paddingTop: '20px' }}>
              <form method="post" onSubmit={handleSetupGelanggang}>
                <h4>Setup Gelanggang</h4>
                <div className="mb-3 row">
                  <label className="col-form-label col-sm-3" htmlFor="jumlah_gelanggang">
                    Tentukan Jumlah Gelanggang
                  </label>
                  <div className="col-sm-3">
                    <select
                      id="jumlah_gelanggang"
                      name="jumlah_gelanggang"
                      className="form-control"
                      defaultValue=""
                    >
                      <option value="" />
                      {[1, 2, 3, 4].map((jumlah) => (
                        <option key={jumlah} value={jumlah}>
                          {jumlah} gelanggang
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-sm-3">
                    <button type="submit" className="btn btn-primary">
                      Buat Gelanggang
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
          title="Atur Nomor Partai dan Nomor Gelanggang"
          busy={action.busy}
          error={action.error}
          onCancel={() => {
            action.clearError()
            setAturan(null)
          }}
          onSubmit={(values) => submitAturan(aturan, values)}
        >
          <div className="mb-3">
            <label className="form-label" htmlFor="nomor_partai">
              Nomor Partai
            </label>
            <input
              id="nomor_partai"
              name="nomor_partai"
              type="text"
              className="form-control"
              defaultValue={aturan.nomor_partai ?? ''}
              autoFocus
            />
          </div>
          <div className="mb-3">
            <label className="form-label" htmlFor="nomor_gelanggang">
              Nomor Gelanggang
            </label>
            <select
              id="nomor_gelanggang"
              name="nomor_gelanggang"
              className="form-control"
              defaultValue={aturan.nomor_gelanggang ?? ''}
            >
              <option value="">Pilih Nomor Gelanggang</option>
              {Array.from({ length: jumlahGelanggang }, (_, index) => index + 1).map((nomor) => (
                <option key={nomor} value={nomor}>
                  Gelanggang {nomor}
                </option>
              ))}
            </select>
          </div>
        </LegacyDialog>
      ) : null}
    </div>
  )
}

interface RoundTableProps {
  rows: TandingMatchRow[]
  busy: boolean
  onAtur: (row: TandingMatchRow) => void
}

/** One `datatables-pertandingan` card: the legacy 10-column round table. */
function RoundTable({ rows, busy, onAtur }: RoundTableProps) {
  const visibleRows = rows.filter((row) => row.merah !== null && row.biru !== null)

  const columns: TableColumn<TandingMatchRow>[] = [
    {
      id: 'partai',
      name: 'Partai',
      width: '90px',
      sortable: false,
      cell: (row) => orDash(row.nomor_partai),
    },
    {
      id: 'gelanggang',
      name: 'Gelanggang',
      width: '120px',
      sortable: false,
      cell: (row) => orDash(row.nomor_gelanggang),
    },
    {
      id: 'kelas',
      name: 'Kelas',
      sortable: false,
      selector: (row) => row.kelas?.nama ?? '',
      cell: (row) => row.kelas?.nama ?? '',
    },
    {
      id: 'merah',
      name: <span className="d-inline-block">Sudut Merah</span>,
      sortable: false,
      cell: (row) => <PesertaCell peserta={row.merah} />,
    },
    {
      id: 'biru',
      name: <span className="d-inline-block">Sudut Biru</span>,
      sortable: false,
      cell: (row) => <PesertaCell peserta={row.biru} />,
    },
    {
      id: 'jenis',
      name: 'Jenis',
      sortable: false,
      selector: (row) => row.jenis,
      cell: (row) => row.jenis,
    },
    {
      id: 'status',
      name: 'Status',
      sortable: false,
      selector: (row) => row.status.value,
      cell: (row) => row.status.value,
    },
    {
      id: 'pemenang',
      name: 'Pemenang',
      sortable: false,
      cell: (row) => orDash(row.pemenang),
    },
    {
      id: 'alasan',
      name: <span className="d-inline-block">Alasan Kemenangan</span>,
      width: '180px',
      sortable: false,
      cell: (row) => orDash(row.alasan_kemenangan),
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
            data-id={row.id}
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
      data={visibleRows}
      keyField="id"
      searchPlaceholder="Cari pertandingan…"
      searchText={rowSearch}
      noDataText="Tidak ada data."
    />
  )
}

interface VenueSectionProps {
  data: JadwalTandingScreen
  busy: boolean
  onStart: (row: TandingMatchRow, nomorGelanggang: number) => void
  onStop: (row: TandingMatchRow, nomorGelanggang: number) => void
  cetakSuffix: string
}

/** The `Jadwal Tanding` block: print link + one card per configured venue. */
function VenueSection({ data, busy, onStart, onStop, cetakSuffix }: VenueSectionProps) {
  const jumlahGelanggang = data.tournament.jumlah_gelanggang ?? 0
  const venues = Array.from({ length: jumlahGelanggang }, (_, index) => index + 1)

  return (
    <>
      <div className="row mb-2">
        <div className="col-8">
          <div>
            <h4>Jumlah Gelanggang : {jumlahGelanggang}</h4>
            <a
              href={`${CETAK_SEMUA_URL}${cetakSuffix}`}
              className="mb-1 btn btn-sm btn-info"
            >
              Cetak Jadwal
            </a>
          </div>
        </div>
      </div>
      {venues.map((nomorGelanggang) => {
        const rows = data.gelanggangMap[String(nomorGelanggang)] ?? []
        return (
          <div className="row" key={nomorGelanggang}>
            <div className="col-12">
              <div className="card">
                <div className="card-header">
                  <h4>Gelanggang {nomorGelanggang}</h4>
                  <a
                    href={`/tanding/gelanggang/${nomorGelanggang}`}
                    className="mb-1 btn btn-sm btn-success"
                  >
                    Luncurkan Gelanggang
                  </a>
                  <a
                    href={`${CETAK_GELANGGANG_URL}${cetakSuffix}&nomor_gelanggang=${nomorGelanggang}`}
                    className="mb-1 btn btn-sm btn-info"
                  >
                    Cetak Jadwal
                  </a>
                </div>
                <div className="card-body">
                  <VenueTable
                    rows={rows}
                    busy={busy}
                    nomorGelanggang={nomorGelanggang}
                    onStart={onStart}
                    onStop={onStop}
                  />
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}

interface VenueTableProps {
  rows: TandingMatchRow[]
  busy: boolean
  nomorGelanggang: number
  onStart: (row: TandingMatchRow, nomorGelanggang: number) => void
  onStop: (row: TandingMatchRow, nomorGelanggang: number) => void
}

/** One `datatables-kategori` venue card: 7 columns including start/stop. */
function VenueTable({ rows, busy, nomorGelanggang, onStart, onStop }: VenueTableProps) {
  const columns: TableColumn<TandingMatchRow>[] = [
    {
      id: 'partai',
      name: <span className="d-inline-block">No Partai</span>,
      width: '110px',
      sortable: true,
      selector: (row) => row.nomor_partai ?? '',
      cell: (row) => orDash(row.nomor_partai),
    },
    {
      id: 'kelas',
      name: 'Kelas',
      sortable: true,
      selector: (row) => row.kelas?.nama ?? '',
      cell: (row) => row.kelas?.nama ?? '',
    },
    {
      id: 'merah',
      name: <span className="d-inline-block">Sudut Merah</span>,
      sortable: true,
      selector: (row) => pesertaSearch(row.merah),
      cell: (row) => <PesertaCell peserta={row.merah} />,
    },
    {
      id: 'biru',
      name: <span className="d-inline-block">Sudut Biru</span>,
      sortable: true,
      selector: (row) => pesertaSearch(row.biru),
      cell: (row) => <PesertaCell peserta={row.biru} />,
    },
    {
      id: 'jenis',
      name: 'Jenis',
      sortable: true,
      selector: (row) => row.jenis,
      cell: (row) => row.jenis,
    },
    {
      id: 'status',
      name: 'Status',
      sortable: true,
      selector: (row) => row.status.value,
      cell: (row) => row.status.value,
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
              onClick={() => onStart(row, nomorGelanggang)}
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
              onClick={() => onStop(row, nomorGelanggang)}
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
      searchPlaceholder="Cari pertandingan…"
      searchText={rowSearch}
      noDataText="Tidak ada data."
    />
  )
}
