/**
 * Small presentational parts shared by the seni role screens. The markup keeps
 * the legacy Bootstrap 3 classes and the tournament header layout; the only
 * behavioural difference is that Bootstrap's modal JS is replaced by
 * `LiveModal` (same `modal fade pg-show-modal` classes, no jQuery).
 */
import type { ReactNode } from 'react'
import type { SeniScheduleRow, SeniTournamentHeader } from '@shared/live-seni'

/** Full-width tournament header used by the dewan sheet (tunggal keeps logos). */
export function TournamentHead({
  tournament,
  withLogos,
}: {
  tournament: SeniTournamentHeader | null
  withLogos: boolean
}) {
  const name = tournament?.nama ?? ''
  const tempat = tournament?.tempat ?? ''
  const waktu = tournament?.waktu ?? ''
  if (!withLogos) {
    return (
      <div className="text-center">
        <h4>
          <b>
            <span id="nama-turnamen">{name}</span>
            <br />
            <span id="tempat-turnamen">{tempat}</span>
            <br />
            <span id="waktu-turnamen">{waktu}</span>
          </b>
        </h4>
      </div>
    )
  }
  return (
    <div className="text-center row">
      {withLogos ? (
        <div className="col-sm-4">
          {tournament?.logo_1 ? (
            <img style={{ width: '150px', height: '150px' }} src={tournament.logo_1} alt="" />
          ) : null}
        </div>
      ) : null}
      <div className={withLogos ? 'col-sm-4' : 'col-sm-12'}>
        {withLogos ? (
          <h4>
            <b>
              <span id="nama-turnamen" className="f-16">
                {name}
              </span>
              <br />
              <span id="tempat-turnamen" className="f-16">
                {tempat}
              </span>
              <br />
              <span id="waktu-turnamen" className="f-16">
                {waktu}
              </span>
            </b>
          </h4>
        ) : (
          <h4>
            <b>
              <span id="nama-turnamen">{name}</span>
              <br />
              <span id="tempat-turnamen">{tempat}</span>
              <br />
              <span id="waktu-turnamen">{waktu}</span>
            </b>
          </h4>
        )}
      </div>
      {withLogos ? (
        <div className="col-sm-4">
          {tournament?.logo_2 ? (
            <img style={{ width: '150px', height: '150px' }} src={tournament.logo_2} alt="" />
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** Display header (logs + tournament name + category); same in all three types. */
export function DisplayHeader({
  tournament,
  pertandingan,
}: {
  tournament: SeniTournamentHeader | null
  pertandingan: SeniScheduleRow
}) {
  return (
    <div className="row">
      <table className="table text-center table-borderless table-noborder">
        <thead>
          <tr style={{ paddingLeft: '10%', paddingRight: '10%' }}>
            <th rowSpan={1} colSpan={1} className="text-center" style={{ width: '20%', verticalAlign: 'middle' }}>
              {tournament?.logo_1 ? (
                <img style={{ width: '150px', height: '150px' }} src={tournament.logo_1} alt="" />
              ) : null}
            </th>
            <th className="text-center" style={{ width: '60%', fontSize: '50px', verticalAlign: 'middle' }}>
              <h1>{tournament?.nama ?? ''}</h1>
              <h3>{pertandingan.kategori?.nama ?? ''}</h3>
            </th>
            <th rowSpan={1} colSpan={1} className="text-center" style={{ width: '20%', verticalAlign: 'middle' }}>
              {tournament?.logo_2 ? (
                <img style={{ width: '150px', height: '150px' }} src={tournament.logo_2} alt="" />
              ) : null}
            </th>
          </tr>
        </thead>
      </table>
    </div>
  )
}

/** Placeholder while the `/api/v2` loader answers. */
export function SeniLoading() {
  return (
    <div className="container" id="container">
      <div className="alert alert-info" role="status">
        Memuat data pertandingan…
      </div>
    </div>
  )
}

/** Loader failure (404 = no running/published match, or no active tournament). */
export function SeniError({ message }: { message: string }) {
  return (
    <div className="container" id="container">
      <div className="alert alert-danger" role="alert">
        <div className="alert-message">{message}</div>
        <a className="alert-link" href="/tournament">
          Kembali ke daftar turnamen
        </a>
      </div>
    </div>
  )
}

/**
 * Inline realtime v2 failure (ack error, outbox retry exhaustion, token/socket
 * error). Kept as a plain Bootstrap alert so a refused command is visible on
 * the tablet instead of being dropped silently.
 */
export function SeniLiveAlert({
  error,
  onDismiss,
}: {
  error: { code: string; message: string } | null
  onDismiss?: () => void
}) {
  if (error === null) return null
  return (
    <div className="alert alert-danger alert-dismissible" role="alert">
      {onDismiss ? (
        <button type="button" className="close" aria-label="Tutup" onClick={onDismiss}>
          <span aria-hidden="true">×</span>
        </button>
      ) : null}
      <strong>{error.code}</strong> {error.message}
    </div>
  )
}

/**
 * Bootstrap-3 modal replacement: same `.modal.fade.pg-show-modal` markup, shown
 * with `style={{display:'block'}}` + a backdrop. Rendered only while open so the
 * page is idle for `networkidle2` PDF snapshots.
 */
export function LiveModal({
  id,
  open,
  title,
  onClose,
  children,
  footer,
  className,
}: {
  id: string
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  className?: string
}) {
  if (!open) return null
  return (
    <>
      <div
        className={['modal fade pg-show-modal in', className].filter(Boolean).join(' ')}
        id={id}
        tabIndex={-1}
        role="dialog"
        aria-hidden={false}
        style={{ display: 'block' }}
      >
        <div className="modal-dialog">
          <div className="modal-content">
            <div className="modal-header">
              <button type="button" className="close" onClick={onClose} aria-hidden="true">
                &times;
              </button>
              <h4 className="modal-title">{title}</h4>
            </div>
            <div className="modal-body">{children}</div>
            <div className="modal-footer">
              {footer ?? (
                <button type="button" className="btn btn-info" onClick={onClose}>
                  OK
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="modal-backdrop fade in" />
    </>
  )
}

/** Judge-number modal (`#modalAwal`, regu keeps its legacy class name). */
export function JuriNumberModal({
  open,
  className,
  selectClassName,
  connectClassName,
  value,
  onChange,
  onConnect,
}: {
  open: boolean
  className?: string
  selectClassName: string
  connectClassName: string
  value: number
  onChange: (value: number) => void
  onConnect: () => void
}) {
  return (
    <LiveModal
      id="modalAwal"
      open={open}
      title="Masukkan Nomor Juri"
      onClose={() => undefined}
      className={className}
      footer={
        <button type="button" className={`btn btn-info ${connectClassName}`} onClick={onConnect}>
          Connect
        </button>
      }
    >
      <div className="form-group">
        <b>Nomor Juri</b>
        <br />
        <select
          className={`form-control ${selectClassName}`}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
        >
          {[1, 2, 3, 4, 5].map((number) => (
            <option key={number} value={number}>
              {number}
            </option>
          ))}
        </select>
      </div>
    </LiveModal>
  )
}

/** "Pemain Diskualifikasi" modal (`#modalDis`). */
export function DisqualifiedModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <LiveModal id="modalDis" open={open} title="Pemain Diskualifikasi" onClose={onClose}>
      <h3 className="text-center"> Pesilat Telah Didiskualifikasi</h3>
      <div className="text-center">
        <button
          type="button"
          className="btn btn-success text-center"
          style={{ fontSize: '18px' }}
          onClick={() => window.location.reload()}
        >
          SELESAI
        </button>
      </div>
    </LiveModal>
  )
}

/** `#konfirmDis` — irreversible DIS confirmation. */
export function ConfirmDisqualifiedModal({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <LiveModal
      id="konfirmDis"
      open={open}
      title="Konfirmasi Diskualifikasi"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-info" onClick={onClose}>
            Tidak
          </button>
          <button type="button" className="btn btn-danger btn-konfirm-dis" onClick={onConfirm}>
            Iya
          </button>
        </>
      }
    >
      <p>Yakin Ingin mendiskualifikasi Peserta ?</p>
    </LiveModal>
  )
}

/** Publish/PDF action row of the dewan sheet (hidden with `?for_printed=1`). */
export function DewanActions({
  onPublish,
  onExportPdf,
}: {
  onPublish: () => void
  onExportPdf: () => void
}) {
  return (
    <div className="row" style={{ marginTop: '30px' }}>
      <div className="col-md-4">
        <button
          type="button"
          className="btn btn-success js-seni-pengumuman-skor"
          style={{ margin: '5px' }}
          onClick={onPublish}
        >
          Pengumuman Skor
        </button>
        <button
          type="button"
          className="btn btn-white js-dewan-tanding__save-pdf"
          style={{ margin: '5px' }}
          onClick={onExportPdf}
        >
          Export to PDF
        </button>
      </div>
    </div>
  )
}

/** The five-juror signature block printed on every dewan sheet. */
export function SignatureBlock() {
  return (
    <>
      <table
        className="table table-bordered table-condensed text-center"
        style={{ fontSize: '10px', tableLayout: 'fixed', width: '100%', marginTop: '20px' }}
      >
        <thead>
          <tr className="text-center" style={{ fontSize: '11px' }}>
            <th colSpan={5} className="text-center">
              TANDA TANGAN
            </th>
          </tr>
          <tr className="text-center" style={{ fontSize: '11px' }}>
            {[1, 2, 3, 4, 5].map((number) => (
              <th key={number} rowSpan={1} className="text-center" style={{ verticalAlign: 'middle' }}>
                JURI {number}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="text-center" style={{ color: 'white' }}>
              <br />
              <br />
              <br />
            </td>
            <td></td>
            <td></td>
            <td className="text-center"></td>
            <td></td>
          </tr>
        </tbody>
      </table>
      <div className="text-right" style={{ marginTop: '20px' }}>
        KETUA PERTANDINGAN
        <br />
        <br />
        <br />
        <br />
        ____________________
      </div>
    </>
  )
}
