import { useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from '@tanstack/react-router'
import { Feather } from '../components/Feather'
import { pageBase, useTid } from '../lib/tournament'
import { useTournamentQuery } from '../queries'

/**
 * React port of `resources/views/layouts/layout.edge` (AdminKit shell).
 *
 * Contract kept from the legacy layout:
 * - `.wrapper` > `nav#sidebar.sidebar` + `.main` (topbar, `main.content`, footer),
 * - the sidebar item order, headers and icons,
 * - `active` when the current pathname *includes* the item's segment (the
 *   legacy Edge template uses `url.includes(...)` on the full URL),
 * - every tournament link is under `/turnamen/<tid>` (the tournament in the URL),
 *   and only the Turnamen link shows on the list page (no tid in the URL),
 * - a `Turnamen : <nama>` badge for the tournament in the URL,
 * - `#sidebar.collapsed` toggled by the hamburger (the legacy CSS collapses via
 *   `body:not([data-sidebar=right]) .sidebar.collapsed { margin-left: -260px }`),
 * - the Peserta submenu is state-driven (`collapse show` / `collapse hide`),
 *   so no Bootstrap JS is needed.
 *
 * Deliberate differences (deferred, documented in `web/README.md`):
 * - the legacy "Buat Jadwal" sidebar CTAs are not rendered: schedule
 *   generation lives on the Jadwal screens, not in the shell,
 * - icons are inline SVG from `feather-icons` instead of `<i data-feather>`
 *   plus the runtime `feather.replace()`,
 * - the settings dropdown in the topbar has no dropdown JS (it only shows on
 *   narrow screens in the legacy UI too).
 */
export function AdminLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const tid = useTid()
  const hasTournament = Number.isInteger(tid) && tid > 0
  const base = hasTournament ? pageBase(tid) : ''
  const tournament = useTournamentQuery().data?.data.tournament

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [pesertaOpen, setPesertaOpen] = useState(false)

  /** Legacy `{{ url.includes(segment) ? 'active' : '' }}`. */
  const isActive = (segment: string) => pathname.includes(segment)

  // Legacy sidebar conditionals: both schedule flags must be 1 for Rekap.
  const jadwalGenerated = tournament?.jadwal_generated === 1
  const jadwalSeniGenerated = tournament?.jadwal_seni_generated === 1

  return (
    <div className="wrapper">
      <link rel="stylesheet" href="/css/app.css" precedence="admin-app" />
      <link rel="stylesheet" href="/css/digisilat-admin.css" precedence="admin-extra" />
      <nav id="sidebar" className={sidebarCollapsed ? 'sidebar collapsed' : 'sidebar'}>
        <div className="sidebar-content js-simplebar">
          <a className="sidebar-brand" href="/">
            <span className="align-middle">DigiSilat</span>
          </a>

          <ul className="sidebar-nav">
            <SidebarLink to="/" icon="sliders" label="Turnamen" active={!hasTournament} />

            {hasTournament ? (
              <>
              <li className="sidebar-header">Manajemen Data</li>
              <SidebarLink to={`${base}/kategori`} icon="database" label="Kategori" active={isActive('kategori')} />

              <li className={['sidebar-item', isActive('peserta') ? 'active' : ''].join(' ').trim()}>
                <a
                  className={pesertaOpen ? 'sidebar-link' : 'sidebar-link collapsed'}
                  data-bs-toggle="collapse"
                  aria-expanded={pesertaOpen}
                  role="button"
                  tabIndex={0}
                  onClick={() => setPesertaOpen((open) => !open)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setPesertaOpen((open) => !open)
                    }
                  }}
                >
                  <Feather name="users" /> <span className="align-middle">Peserta</span>
                </a>
                <ul
                  id="peserta"
                  className={
                    pesertaOpen ? 'sidebar-dropdown list-unstyled collapse show' : 'sidebar-dropdown list-unstyled collapse hide'
                  }
                  data-bs-parent="#sidebar"
                >
                  <li className="sidebar-item">
                    <a className="sidebar-link" href={`${base}/peserta/tanding`}>
                      Tanding
                    </a>
                  </li>
                  <li className="sidebar-item">
                    <a className="sidebar-link" href={`${base}/peserta/seni`}>
                      Seni
                    </a>
                  </li>
                </ul>
              </li>

              <li className="sidebar-header">Undian</li>
              <SidebarLink
                to={`${base}/undian/tanding`}
                icon="layers"
                label="Undian Tanding"
                active={isActive('/undian/tanding')}
              />
              <SidebarLink
                to={`${base}/undian/seni`}
                icon="layers"
                label="Undian Seni"
                active={isActive('/undian/seni')}
              />

              <li className="sidebar-header">Pertandingan</li>
              {jadwalGenerated ? (
                <SidebarLink
                  to={`${base}/pertandingan/jadwal/tanding`}
                  icon="users"
                  label="Jadwal Tanding"
                  active={isActive('/pertandingan/jadwal/tanding')}
                />
              ) : null}
              {jadwalSeniGenerated ? (
                <SidebarLink
                  to={`${base}/pertandingan/jadwal/seni`}
                  icon="wind"
                  label="Jadwal Seni"
                  active={isActive('/pertandingan/jadwal/seni')}
                />
              ) : null}

              {jadwalGenerated && jadwalSeniGenerated ? (
                <>
                  <li className="sidebar-header">Rekap</li>
                  <SidebarLink
                    to={`${base}/pertandingan/rekap-juara`}
                    icon="list"
                    label="Rekap Juara"
                    active={isActive('/pertandingan/rekap-juara')}
                  />
                  <SidebarLink
                    to={`${base}/pertandingan/rekap-medali`}
                    icon="list"
                    label="Rekap Medali"
                    active={isActive('/pertandingan/rekap-medali')}
                  />
              </>
            ) : null}
              </>
            ) : null}
          </ul>
        </div>
      </nav>

      <div className="main">
        <nav className="navbar navbar-expand navbar-light navbar-bg">
          <a
            className="sidebar-toggle d-flex"
            role="button"
            tabIndex={0}
            aria-label="Buka/tutup sidebar"
            aria-expanded={!sidebarCollapsed}
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                setSidebarCollapsed((collapsed) => !collapsed)
              }
            }}
          >
            <i className="hamburger align-self-center" />
          </a>
          {tournament ? (
            <div className="turnamen-active-text">
              <span className="badge bg-primary">Turnamen : {tournament.nama}</span>
            </div>
          ) : null}
          <div className="navbar-collapse collapse">
            <ul className="navbar-nav navbar-align">
              <li className="nav-item dropdown">
                <a
                  className="nav-icon dropdown-toggle d-inline-block d-sm-none"
                  href="#"
                  data-toggle="dropdown"
                  aria-label="Pengaturan"
                >
                  <Feather name="settings" className="align-middle" />
                </a>
              </li>
            </ul>
          </div>
        </nav>

        <main className="content">{children}</main>

        <footer className="footer">
          <div className="container-fluid">
            <div className="row text-muted">
              <div className="col-6 text-left">
                <p className="mb-0">
                  <a href="/" className="text-muted">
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

interface SidebarLinkProps {
  to: string
  icon: string
  label: string
  active: boolean
}

/** One `li.sidebar-item > a.sidebar-link` entry, exactly like the legacy list. */
function SidebarLink({ to, icon, label, active }: SidebarLinkProps) {
  return (
    <li className={active ? 'sidebar-item active' : 'sidebar-item'}>
      <a className="sidebar-link" href={to}>
        <Feather name={icon} /> <span className="align-middle">{label}</span>
      </a>
    </li>
  )
}
