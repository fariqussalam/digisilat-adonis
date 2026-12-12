/**
 * Single React replacement for `partials/pengumuman.edge` and the inline copy in
 * `tanding/dewan.edge:393-461` (spec §1.6): same Bootstrap modal classes, same
 * fields, same announce request (`POST .../live/tanding/announce`).
 *
 * Behaviour preserved from `digisilat-admin.js:721-770`:
 * - `sudut` options come from `window.sudut`, `alasan_kemenangan` from
 *   `window.alasanKemenangan` (now the constants in `@shared/live`);
 * - choosing **Menang Angka** reveals the point inputs and GETs
 *   `.../live/tanding/nilai/:id` for the tied judges, rendered with the
 *   `juriSeriTemplate` markup (radios `pemenang_juri_<n>`);
 * - the hidden `url` was rendered empty by legacy (Q16); React passes the
 *   current same-origin screen path so the 302 returns here.
 */
import { useEffect, useState, type FormEvent } from 'react'
import {
  TANDING_ALASAN_KEMENANGAN_LIST,
  TANDING_SUDUT_LIST,
  type PertandinganId,
} from '@shared/live'
import {
  fetchNilaiSeri,
  submitPengumumanPemenang,
  type JuriSeri,
} from '../../../lib/live/mutations'
import { useTid } from '../../../lib/tournament'

const PLACEHOLDER_SUDUT = 'Pilih Sudut'
const PLACEHOLDER_ALASAN = 'Pilih Alasan Kemenangan'

export interface PengumumanPemenangModalProps {
  pertandinganId: PertandinganId
  /** Same-origin path the POST redirects back to. */
  currentUrl: string
  open: boolean
  onClose: () => void
}

export function PengumumanPemenangModal({
  pertandinganId,
  currentUrl,
  open,
  onClose,
}: PengumumanPemenangModalProps) {
  const tid = useTid()
  const [sudut, setSudut] = useState<string>(PLACEHOLDER_SUDUT)
  const [alasan, setAlasan] = useState<string>(PLACEHOLDER_ALASAN)
  const [poinMerah, setPoinMerah] = useState('0')
  const [poinBiru, setPoinBiru] = useState('0')
  const [pemenangJuri, setPemenangJuri] = useState<Record<string, string>>({})
  const [juriSeri, setJuriSeri] = useState<JuriSeri[] | null>(null)
  const [seriError, setSeriError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Every open starts from the legacy "Pilih …" state.
  useEffect(() => {
    if (!open) return
    setSudut(PLACEHOLDER_SUDUT)
    setAlasan(PLACEHOLDER_ALASAN)
    setPoinMerah('0')
    setPoinBiru('0')
    setPemenangJuri({})
    setJuriSeri(null)
    setSeriError(null)
    setError(null)
  }, [open])

  // Menang Angka ⇒ GET the tied judges (legacy change handler).
  useEffect(() => {
    if (!open || alasan !== 'Menang Angka') return
    let cancelled = false
    setSeriError(null)
    void fetchNilaiSeri(tid, pertandinganId)
      .then((rows) => {
        if (!cancelled) setJuriSeri(rows)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setSeriError(cause instanceof Error ? cause.message : 'Gagal memuat nilai juri seri.')
      })
    return () => {
      cancelled = true
    }
  }, [open, alasan, pertandinganId, tid])

  if (!open) return null

  const menangAngka = alasan === 'Menang Angka'

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSubmitting(true)
    setError(null)
    void submitPengumumanPemenang(tid, {
      pertandingan_id: pertandinganId,
      sudut,
      alasan_kemenangan: alasan,
      poin_merah: menangAngka ? poinMerah : undefined,
      poin_biru: menangAngka ? poinBiru : undefined,
      pemenang_juri: pemenangJuri,
      url: currentUrl,
    }).then(() => { setSubmitting(false); onClose() }).catch((cause: unknown) => {
      setSubmitting(false)
      setError(cause instanceof Error ? cause.message : 'Gagal menyimpan pengumuman.')
    })
  }

  return (
    <>
      <div className="modal-backdrop fade show" onClick={onClose} />
      <div
        className="modal fade show"
        tabIndex={-1}
        role="dialog"
        aria-hidden="true"
        aria-modal="true"
        style={{ display: 'block' }}
        id="modalPengumumanPemenang"
      >
        <div className="modal-dialog" role="document">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title">Pengumuman Pemenang</h5>
            </div>
            <form name="form-pengumuman-pemenang" method="POST" onSubmit={handleSubmit}>
              <div className="modal-body">
                <input type="hidden" name="pertandingan_id" value={String(pertandinganId)} />
                <input type="hidden" name="url" value={currentUrl} />
                <div className="row m-b-10">
                  <div className="m-b-5 col-md-6">
                    <label className="form-label">Sudut</label>
                    <select
                      className="form-control mb-3"
                      name="sudut"
                      value={sudut}
                      onChange={(event) => setSudut(event.target.value)}
                    >
                      <option>{PLACEHOLDER_SUDUT}</option>
                      {TANDING_SUDUT_LIST.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="m-b-5 col-md-6">
                    <label className="form-label">Alasan Kemenangan</label>
                    <select
                      className="form-control mb-3"
                      name="alasan_kemenangan"
                      value={alasan}
                      onChange={(event) => setAlasan(event.target.value)}
                    >
                      <option>{PLACEHOLDER_ALASAN}</option>
                      {TANDING_ALASAN_KEMENANGAN_LIST.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="container-pengumuman">
                  {menangAngka ? (
                    <>
                      <div className="row">
                        <div className="mb-3 col-md-6" style={{ marginBottom: 3 }}>
                          <label className="form-label">Poin Merah</label>
                          <input
                            type="number"
                            className="form-control"
                            name="poin_merah"
                            value={poinMerah}
                            onChange={(event) => setPoinMerah(event.target.value)}
                          />
                        </div>
                        <div className="mb-3 col-md-6" style={{ marginBottom: 3 }}>
                          <label className="form-label">Poin Biru</label>
                          <input
                            type="number"
                            className="form-control"
                            name="poin_biru"
                            value={poinBiru}
                            onChange={(event) => setPoinBiru(event.target.value)}
                          />
                        </div>
                      </div>
                      {juriSeri && juriSeri.length > 0 ? (
                        <div className="row angka-seri" style={{ margin: 15 }}>
                          <h4>Juri Seri</h4>
                          {juriSeri.map((juri) => {
                            const name = `pemenang_juri_${juri.nomor_juri}`
                            const key = String(juri.nomor_juri)
                            return (
                              <div className="col-md-5" key={juri.nomor_juri}>
                                <span>
                                  <b>Juri {juri.nomor_juri} </b>
                                </span>
                                <ul>
                                  <li>Nilai Merah = {juri.nilai_merah}</li>
                                  <li>Hukuman Merah = {juri.hukuman_merah}</li>
                                  <li>Nilai Biru = {juri.nilai_biru}</li>
                                  <li>Hukuman Biru = {juri.hukuman_biru}</li>
                                  <div className="mt-1">
                                    <h5>Pemenang</h5>
                                    <input
                                      type="radio"
                                      className="m-2"
                                      name={name}
                                      value="merah"
                                      checked={pemenangJuri[key] === 'merah'}
                                      onChange={() =>
                                        setPemenangJuri((current) => ({ ...current, [key]: 'merah' }))
                                      }
                                    />
                                    <label>Merah</label>
                                    <input
                                      type="radio"
                                      className="m-2"
                                      name={name}
                                      value="biru"
                                      checked={pemenangJuri[key] === 'biru'}
                                      onChange={() =>
                                        setPemenangJuri((current) => ({ ...current, [key]: 'biru' }))
                                      }
                                    />
                                    <label>Biru</label>
                                  </div>
                                </ul>
                              </div>
                            )
                          })}
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </div>
                {seriError ? (
                  <div className="alert alert-danger mb-0" role="alert">
                    {seriError}
                  </div>
                ) : null}
                {error ? (
                  <div className="alert alert-danger mt-2 mb-0" role="alert">
                    {error}
                  </div>
                ) : null}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  Close
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  Simpan
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </>
  )
}
