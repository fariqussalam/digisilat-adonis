import type { ReactNode } from 'react'

/**
 * Port of `resources/views/layouts/pertandingan.edge` — the full-screen shell
 * for the arena devices (dewan/display/juri/timer). It deliberately does not
 * use the admin sidebar or `app.css`: the live screens keep their own Bootstrap
 * 3 + application.css look.
 *
 * The legacy layout also rendered hidden `pertandingan_id`, `tournament_id` and
 * `csrf` inputs. React screens get those from their screen loader / socket
 * payload instead of global hidden inputs.
 */
export function PertandinganLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <link rel="stylesheet" href="/pertandingan/lib/bootstrap.min.css" />
      <link rel="stylesheet" href="/pertandingan/assets/css/application.css" />
      <link rel="stylesheet" href="/pertandingan/assets/css/helper.css" />
      <link rel="stylesheet" href="/pertandingan/sticky-footer-navbar.css" />
      <link rel="stylesheet" href="/pertandingan/dist/css/custom.css" />
      {children}
    </>
  )
}
