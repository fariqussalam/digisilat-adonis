import type {
  SeniJuri,
  SeniLivePayload,
  SeniScheduleRow,
  SeniTournamentHeader,
} from '@shared/live-seni'
import type { SeniEmit } from './hooks'

/** Props every dewan sheet (tunggal / ganda / regu) receives. */
export interface DewanSheetProps {
  nomorPool: string
  pertandingan: SeniScheduleRow
  tournament: SeniTournamentHeader | null
  payload: SeniLivePayload | null
  forPrinted: boolean
  onPublish: () => void
  onExportPdf: () => void
}

/** Props every juri pad (tunggal / ganda / regu) receives. */
export interface JuriSheetProps {
  pertandinganId: number
  nomorJuri: number | null
  juri: SeniJuri | null
  emit: SeniEmit
  onSelectJuri: (nomorJuri: number) => void
  onRequestData: () => void
}
