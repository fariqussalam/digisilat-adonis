import type {
  DewanJuriWireEntry,
  HasilSeriWireEntry,
  NilaiWire,
  Sudut,
  TandingPayloadWire,
} from '@shared/live'

/** Legacy `DigiSilat.getSudutList()` / `getRondeList()`. */
export const TANDING_SUDUT: readonly Sudut[] = ['merah', 'biru']
export const TANDING_RONDE: readonly number[] = [1, 2, 3]

export interface NilaiBuckets {
  /** Positive entries' `nilaiString` values (undefined values join as ""). */
  poin: (number | string | undefined)[]
  minus: (number | string | undefined)[]
  jatuhan: (number | string | undefined)[]
  /** Non-jatuhan entries, including the negative ones (legacy quirk). */
  nilaiPoin: (number | string | undefined)[]
  totalRonde: number
  total: number
}

/** `isJatuhan` with the legacy loose `==` semantics preserved. */
export function isJatuhan(nilai: number, nilaiString: number | string | undefined): boolean {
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

export function getPoin(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number,
): (number | string | undefined)[] {
  return stringsFor(penilaian, sudut, ronde, (entry) => entry.nilai > 0)
}

export function getMinus(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number,
): (number | string | undefined)[] {
  return stringsFor(penilaian, sudut, ronde, (entry) => entry.nilai < 0)
}

export function getJatuhan(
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

/** Legacy `getNilaiPoin`: everything that is not a jatuhan (penalties included). */
export function getNilaiPoin(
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

/** Sum of all entries of one corner, optionally limited to one round. */
export function getTotal(
  penilaian: readonly NilaiWire[],
  sudut: Sudut,
  ronde: number | null = null,
): number {
  return penilaian
    .filter((entry) => entry.sudut === sudut && (ronde === null || entry.ronde === ronde))
    .reduce((total, entry) => total + entry.nilai, 0)
}

/** The four dewan/juri buckets for one judge/corner/round. */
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

export interface RingkasanNilai {
  merah: number
  biru: number
  /** Legacy always reports `"total"` (the hukuman tie-break is commented out). */
  justifikasi: string
}

/** `DigiSilat.Juri.getRingkasanNilai`: one vote per judge, ties give 0/0. */
export function getRingkasanNilai(penilaian: readonly NilaiWire[]): RingkasanNilai {
  const totalMerah = getTotal(penilaian, 'merah')
  const totalBiru = getTotal(penilaian, 'biru')
  return {
    merah: totalMerah > totalBiru ? 1 : 0,
    biru: totalBiru > totalMerah ? 1 : 0,
    justifikasi: 'total',
  }
}

/** The five judges in numeric order, with a defensive empty fallback. */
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

/** `hasil_seri` is stored as parsed JSON; normalise the known array shape. */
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
