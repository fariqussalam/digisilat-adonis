import type {
  DewanJuriWireEntry,
  HasilSeriWireEntry,
  NilaiWire,
  Sudut,
  TandingPayloadWire,
} from '@shared/live'

export const TANDING_SUDUT: readonly Sudut[] = ['merah', 'biru']
export const TANDING_RONDE: readonly number[] = [1, 2, 3]

interface NilaiBuckets {
  poin: (number | string | undefined)[]
  minus: (number | string | undefined)[]
  jatuhan: (number | string | undefined)[]
  nilaiPoin: (number | string | undefined)[]
  totalRonde: number
  total: number
}

function isJatuhan(nilai: number, nilaiString: number | string | undefined): boolean {
  return nilai > 0 && (nilaiString === '1+3' || nilaiString === '3' || nilaiString === 3)
}

function stringsFor(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number | null,
  pick: (entry: NilaiWire) => boolean,
): (number | string | undefined)[] {
  return penilaian
    .filter(
      (entry) =>
        entry.sudut === sudut &&
        (ronde === null || entry.ronde === ronde) &&
        pick(entry),
    )
    .map((entry) => entry.nilaiString)
}

function getPoin(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number,
): (number | string | undefined)[] {
  return stringsFor(penilaian, sudut, ronde, (entry) => entry.nilai > 0)
}

function getMinus(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number,
): (number | string | undefined)[] {
  return stringsFor(penilaian, sudut, ronde, (entry) => entry.nilai < 0)
}

function getJatuhan(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number,
): (number | string | undefined)[] {
  return stringsFor(
    penilaian,
    sudut,
    ronde,
    (entry) => isJatuhan(entry.nilai, entry.nilaiString),
  )
}

function getNilaiPoin(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number,
): (number | string | undefined)[] {
  return stringsFor(
    penilaian,
    sudut,
    ronde,
    (entry) => !isJatuhan(entry.nilai, entry.nilaiString),
  )
}

export function getTotal(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number | null = null,
): number {
  return penilaian
    .filter((entry) => entry.sudut === sudut && (ronde === null || entry.ronde === ronde))
    .reduce((total, entry) => total + entry.nilai, 0)
}

export function getNilai(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number,
): NilaiBuckets {
  return {
    poin: getPoin(penilaian, sudut, ronde),
    minus: getMinus(penilaian, sudut, ronde),
    jatuhan: getJatuhan(penilaian, sudut, ronde),
    nilaiPoin: getNilaiPoin(penilaian, sudut, ronde),
    totalRonde: getTotal(penilaian, sudut, ronde),
    total: getTotal(penilaian, sudut),
  }
}

interface RingkasanNilai {
  merah: number
  biru: number
  justifikasi: string
}

export function getRingkasanNilai(penilaian: readonly NilaiWire[]): RingkasanNilai {
  const totalMerah = getTotal(penilaian, 'merah')
  const totalBiru = getTotal(penilaian, 'biru')
  return {
    merah: totalMerah > totalBiru ? 1 : 0,
    biru: totalBiru > totalMerah ? 1 : 0,
    justifikasi: 'total',
  }
}

export function getJudges(
  payload: TandingPayloadWire | null,
): { nomorJuri: number; nama: string; penilaian: NilaiWire[] }[] {
  if (!payload) return []
  return Object.keys(payload.dewanJuri)
    .map((key) => payload.dewanJuri[key])
    .filter((entry): entry is DewanJuriWireEntry => Boolean(entry))
    .map((entry) => ({
      nomorJuri: entry.nomorJuri,
      nama: entry.nama,
      penilaian: entry.penilaian,
    }))
    .sort((a, b) => a.nomorJuri - b.nomorJuri)
}

export function parseHasilSeri(value: unknown): HasilSeriWireEntry[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
    .map((entry) => ({
      nomor_juri: entry['nomor_juri'] as number | string,
      pemenang: entry['pemenang'] as string | undefined,
    }))
    .filter((entry) => entry.nomor_juri !== undefined)
}
