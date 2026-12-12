import type { ReactNode } from 'react'

/**
 * Port of `resources/views/layouts/pertandingan.edge` — the full-screen shell
 * for the arena devices (dewan/display/juri/timer). It deliberately does not
 * use the admin sidebar or `app.css`: the live screens keep their own Bootstrap
 * 3 + application.css look.
 *
 * The legacy layout also rendered hidden `pertandingan_id`, `tournament_id` and
 * hidden inputs. React screens get those from their screen loader / socket
 * payload instead of global hidden inputs.
 */
export function PertandinganLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <link rel="stylesheet" href="/css/live.css" />
      {children}
    </>
  )
}
