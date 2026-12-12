import { useState } from 'react'
import type { PesertaType } from '@shared/peserta'
import { useDeletePesertaMutation } from '../../features/participants/mutations'

/**
 * Legacy `.js-peserta-delete` behaviour: the same confirm copy
 * ("Yakin ingin menghapus data ?"), then a typed `DELETE /api/participants/:type/:id`.
 * The mutation invalidates the list query, so the table updates in place instead
 * of the legacy `location.reload()`.
 */
export function usePesertaDelete(type: PesertaType, tournamentId: number | undefined) {
  const [error, setError] = useState<string | null>(null)
  const mutation = useDeletePesertaMutation(type)

  function remove(row: { id: number; nama: string | null }) {
    if (!tournamentId) return
    if (!window.confirm('Yakin ingin menghapus data ?')) return
    setError(null)
    void mutation.mutateAsync({ id: row.id, tournamentId }).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'Gagal menghapus data.')
    })
  }

  return { error, remove, pending: mutation.isPending }
}
