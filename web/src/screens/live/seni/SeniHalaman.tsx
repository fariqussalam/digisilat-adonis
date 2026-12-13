import { useParams } from '@tanstack/react-router'
import { Placeholder } from '../../Placeholder'
import { SeniDewan } from './SeniDewan'
import { SeniDisplay } from './SeniDisplay'
import { SeniJuri } from './SeniJuri'
import { SeniTimer } from './SeniTimer'

export function SeniHalaman() {
  const params = useParams({ strict: false }) as { halaman?: string }
  switch ((params.halaman ?? '').toLowerCase()) {
    case 'dewan':
      return <SeniDewan />
    case 'display':
      return <SeniDisplay />
    case 'juri':
      return <SeniJuri />
    case 'timer':
      return <SeniTimer />
    default:
      return <Placeholder title="Halaman tidak ditemukan" />
  }
}
