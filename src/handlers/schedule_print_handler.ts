import type { TournamentContext } from '../routes/context'
import { buildSeniPrintList } from '../service/schedule-seni'
import { printTanding } from '../service/schedule-tanding'

type Filter = { jenis: 'seni' | 'tanding'; kelas?: string; kategori?: string; nomor?: string }

export function schedulePrintHandler({ db, tournament, query }: TournamentContext & { query: Filter }) {
  if (query.jenis === 'seni') {
    const rows = buildSeniPrintList(tournament.id, {
      kategori: query.kategori, nomorPool: query.nomor ?? 'not_null', includePool: true,
    }, db)
    return { jenis: 'seni' as const, nama: tournament.nama, rows }
  }
  return { jenis: 'tanding' as const, nama: tournament.nama, rows: printTanding(db, tournament.id, query.kelas, query.nomor) }
}
