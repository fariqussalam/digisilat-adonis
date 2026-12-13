import type { ReactNode } from 'react'

export function LiveAdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="wrapper">
      <link rel="stylesheet" href="/css/admin.css" />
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
