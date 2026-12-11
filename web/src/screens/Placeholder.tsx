/**
 * Temporary page used by the migration scaffold. Every route exists before its
 * screen is ported; an agent replaces the stub with the real implementation.
 */
export function Placeholder({ title, note }: { title: string; note?: string }) {
  return (
    <div className="container-fluid p-0">
      <div className="row mb-1 mb-xl-3">
        <div className="col-auto d-none d-sm-block">
          <h3>{title}</h3>
        </div>
      </div>
      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-body">
              <p className="mb-1">Halaman ini sedang dimigrasikan ke React.</p>
              <p className="text-muted mb-0 small">
                {note ?? 'Data, form dan aksi akan tersedia pada tahap berikutnya.'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
