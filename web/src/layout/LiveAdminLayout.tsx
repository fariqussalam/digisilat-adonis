import type { ReactNode } from 'react'

/**
 * Port of `resources/views/layouts/gelanggang.edge` — the admin shell used by
 * the two live admin pages (`tanding/admin`, `seni/admin`): no sidebar, just the
 * wrapper/main/content/footer frame, so the page can render its full-width
 * match table.
 */
export function LiveAdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="wrapper">
      <link rel="stylesheet" href="/css/app.css" precedence="admin-app" />
      <link rel="stylesheet" href="/css/digisilat-admin.css" precedence="admin-extra" />
      <div className="main">
        <main className="content">{children}</main>
        <footer className="footer">
          <div className="container-fluid">
            <div className="row text-muted">
              <div className="col-6 text-left">
                <p className="mb-0">
                  <a href="#" className="text-muted">
                    <strong>DigiSilat</strong>
                  </a>{' '}
                  &copy;
                </p>
              </div>
              <div className="col-6 text-right" />
            </div>
          </div>
        </footer>
      </div>
    </div>
  )
}
