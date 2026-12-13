import { useConfirm } from '../../components/Confirm'
import { useState } from 'react'
import type { PesertaType } from '@shared/peserta'
import { useDeletePesertaMutation } from '../../features/participants/mutations'

export function usePesertaDelete(type: PesertaType) {
  const confirm = useConfirm()
  const [error, setError] = useState<string | null>(null)
  const mutation = useDeletePesertaMutation(type)

  async function remove(row: { id: number; nama: string | null }) {
    if (!await confirm('Yakin ingin menghapus data ?')) return
    setError(null)
    void mutation.mutateAsync({ id: row.id }).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'Gagal menghapus data.')
    })
  }

  return { error, remove, pending: mutation.isPending }
}
