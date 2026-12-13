interface TournamentFieldsDefaults {
  nama: string
  tempat: string
  waktu: string
}

export function TournamentFields({
  defaults,
  fieldErrors,
}: {
  defaults: TournamentFieldsDefaults
  fieldErrors: Record<string, string[]>
}) {
  return (
    <>
      <div className="row">
        <div className="mb-3 col-md-6">
          <label className="form-label" htmlFor="nama">
            Nama
          </label>
          <input
            type="text"
            className={fieldErrors.nama ? 'form-control is-invalid' : 'form-control'}
            id="nama"
            name="nama"
            defaultValue={defaults.nama}
            placeholder="Nama Turnamen"
            required
          />
          {fieldErrors.nama ? (
            <div className="invalid-feedback d-block">{fieldErrors.nama.join(' ')}</div>
          ) : null}
        </div>
        <div className="mb-3 col-md-6">
          <label className="form-label" htmlFor="tempat">
            Tempat
          </label>
          <input
            type="text"
            className={fieldErrors.tempat ? 'form-control is-invalid' : 'form-control'}
            id="tempat"
            name="tempat"
            defaultValue={defaults.tempat}
            placeholder="Tempat Pelaksanaan Turnamen"
            required
          />
          {fieldErrors.tempat ? (
            <div className="invalid-feedback d-block">{fieldErrors.tempat.join(' ')}</div>
          ) : null}
        </div>
      </div>
      <div className="row">
        <div className="mb-3 col-md-6">
          <label className="form-label" htmlFor="waktu">
            Waktu
          </label>
          <input
            type="text"
            className={fieldErrors.waktu ? 'form-control is-invalid' : 'form-control'}
            id="waktu"
            name="waktu"
            defaultValue={defaults.waktu}
            placeholder="Waktu Pelaksanaan Turnamen"
            required
          />
          {fieldErrors.waktu ? (
            <div className="invalid-feedback d-block">{fieldErrors.waktu.join(' ')}</div>
          ) : null}
        </div>
      </div>
    </>
  )
}
