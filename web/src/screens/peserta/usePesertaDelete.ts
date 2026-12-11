import { useCallback, useState } from 'react'
import { submitLegacyForm } from '../../lib/mutations'
import type { PesertaType } from '@shared/peserta'

/**
 * Legacy `.js-peserta-delete` behaviour: `vex.dialog.confirm` with
 * "Yakin ingin menghapus data ?" (exact copy, note the space before `?`), then
 * `$.ajax` POST `{ type, id, _csrf }` and `location.reload()`.
 *
 * The POST still goes to the frozen route (`/peserta/delete/:type`); the
 * handler answers 302 to the list page, so a native form submit + follow is
 * the closest React equivalent of the reload. `submitLegacyForm` owns the CSRF
 * bootstrap and the confirm dialog.
 */
export function usePesertaDelete(type: PesertaType) {
  const [error, setError] = useState<string | null>(null)

  const remove = useCallback(
    (row: { id: number; nama: string | null }) => {
      setError(null)
      void submitLegacyForm(
        `/peserta/delete/${type}`,
        { type, id: row.id },
        { confirmMessage: 'Yakin ingin menghapus data ?' },
      ).catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'Gagal menghapus data.')
      })
    },
    [type],
  )

  return { error, remove }
}
