import { useParams } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '../../lib/eden'
import { useTid } from '../../lib/tournament'

export function SchedulePrint() {
  const tid = useTid()
  const { jenis } = useParams({ from: '/turnamen/$tid/cetak/$jenis' })
  const params = new URLSearchParams(window.location.search)
  const query = {
    jenis: jenis === 'seni' ? 'seni' as const : 'tanding' as const,
    nomor: params.get('nomor') ?? undefined,
    kelas: params.get('kelas') ?? undefined,
    kategori: params.get('kategori') ?? undefined,
  }
  const { data, error } = useQuery({
    queryKey: ['print', tid, query],
    queryFn: () => unwrap(api.turnamen({ tid }).schedules.print.get({ query })),
  })
  if (error) return <p role="alert">{error.message}</p>
  if (!data) return <p>Memuat jadwal…</p>
  return (
    <main className="p-3">
      <link rel="stylesheet" href="/css/admin.css" />
      <button className="btn btn-primary float-end d-print-none" onClick={() => window.print()}>Cetak Jadwal</button>
      <h2>{data.nama}</h2>
      <h3>Jadwal {data.jenis === 'seni' ? 'Seni' : 'Tanding'}</h3>
      {data.jenis === 'seni' ? (
        <table className="table table-bordered">
          <thead><tr><th>Pool</th><th>No. Penampil</th><th>Kategori</th><th>Pesilat</th><th>Kontingen</th></tr></thead>
          <tbody>{data.rows.map(row => <tr key={row.id}>
            <td>{row.nomor_pool}</td><td>{row.nomor_penampil}</td><td>{row.kategori}</td>
            <td>{row.pesilat}</td><td>{row.kontingen}</td>
          </tr>)}</tbody>
        </table>
      ) : (
        <table className="table table-bordered">
          <thead><tr><th>Gelanggang</th><th>Partai</th><th>Kelas</th><th>Ronde</th><th>Merah</th><th>Biru</th></tr></thead>
          <tbody>{data.rows.map(row => <tr key={row.id}>
            <td>{row.nomor_gelanggang}</td><td>{row.nomor_partai}</td><td>{row.kelas}</td><td>{row.ronde}</td>
            <td>{row.merah_nama}<br />{row.merah_kontingen}</td><td>{row.biru_nama}<br />{row.biru_kontingen}</td>
          </tr>)}</tbody>
        </table>
      )}
    </main>
  )
}
