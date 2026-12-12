import { useParams } from '@tanstack/react-router'
import { Placeholder } from '../../Placeholder'
import { TandingDewan } from './TandingDewan'
import { TandingDisplay } from './TandingDisplay'
import { TandingJuri } from './TandingJuri'
import { TandingTimer } from './TandingTimer'

/**
 * `/turnamen/:tid/tanding/gelanggang/:nomor/:halaman` — the server whitelists
 * dewan/display/juri/timer (legacy also rendered an arbitrary view path).
 * One React route dispatches to the four role screens.
 */
export function TandingHalaman() {
  const params = useParams({ strict: false }) as { halaman?: string }
  switch ((params.halaman ?? '').toLowerCase()) {
    case 'dewan':
      return <TandingDewan />
    case 'display':
      return <TandingDisplay />
    case 'juri':
      return <TandingJuri />
    case 'timer':
      return <TandingTimer />
    default:
      return <Placeholder title="Halaman tidak ditemukan" />
  }
}
