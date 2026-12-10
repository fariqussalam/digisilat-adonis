/**
 * Minimal dependency-free PNG codec (enough for Chromium screenshots) plus a
 * per-pixel diff used by `screenshots.ts`.
 *
 * Supported PNGs: 8-bit, non-interlaced, colour types 0 (gray), 2 (RGB),
 * 4 (gray+alpha), 6 (RGBA). Chromium's `page.screenshot({type:'png'})` emits
 * colour type 2 (RGB), which is covered. Anything else is a setup error with
 * an explicit message rather than a wrong diff.
 *
 * No image library is added: PNG is DEFLATE + per-row filters, both available
 * in Bun as `Bun.inflateSync` / `Bun.deflateSync`.
 */

import { deflateSync, inflateSync } from 'node:zlib'

export class PngError extends Error {
  override name = 'PngError'
}

const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export interface DecodedPng {
  width: number
  height: number
  channels: number
  data: Uint8Array
}

function readU32(buffer: Uint8Array, offset: number): number {
  return (
    ((buffer[offset]! << 24) >>> 0) +
    (buffer[offset + 1]! << 16) +
    (buffer[offset + 2]! << 8) +
    buffer[offset + 3]!
  )
}

function writeU32(buffer: Uint8Array, offset: number, value: number): void {
  buffer[offset] = (value >>> 24) & 0xff
  buffer[offset + 1] = (value >>> 16) & 0xff
  buffer[offset + 2] = (value >>> 8) & 0xff
  buffer[offset + 3] = value & 0xff
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(buffer: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]!) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

const CHANNELS_BY_COLOR_TYPE: Record<number, number> = {
  0: 1,
  2: 3,
  4: 2,
  6: 4,
}

export function decodePng(input: Uint8Array): DecodedPng {
  if (input.length < 8) throw new PngError('file too short to be a PNG')
  for (let i = 0; i < SIGNATURE.length; i++) {
    if (input[i] !== SIGNATURE[i]) throw new PngError('not a PNG file (bad signature)')
  }

  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = -1
  let interlace = 0
  const idatChunks: Uint8Array[] = []
  let sawIend = false

  while (offset + 12 <= input.length) {
    const length = readU32(input, offset)
    const type = String.fromCharCode(
      input[offset + 4]!,
      input[offset + 5]!,
      input[offset + 6]!,
      input[offset + 7]!,
    )
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > input.length) throw new PngError(`truncated PNG chunk ${type}`)
    const data = input.subarray(dataStart, dataEnd)

    if (type === 'IHDR') {
      width = readU32(data, 0)
      height = readU32(data, 4)
      bitDepth = data[8]!
      colorType = data[9]!
      const compression = data[10]!
      const filter = data[11]!
      interlace = data[12]!
      if (compression !== 0) throw new PngError(`unsupported PNG compression method ${compression}`)
      if (filter !== 0) throw new PngError(`unsupported PNG filter method ${filter}`)
    } else if (type === 'IDAT') {
      idatChunks.push(data)
    } else if (type === 'IEND') {
      sawIend = true
      break
    } else if ((type.charCodeAt(0) & 0x20) === 0 && type !== 'PLTE') {
      // Unknown critical chunk: parsing would be unsafe.
      throw new PngError(`unsupported critical PNG chunk ${type}`)
    }

    offset = dataEnd + 4
  }

  if (width <= 0 || height <= 0) throw new PngError('PNG has no valid IHDR dimensions')
  if (sawIend === false && idatChunks.length === 0) throw new PngError('PNG has no image data')
  if (bitDepth !== 8) throw new PngError(`unsupported PNG bit depth ${bitDepth} (only 8-bit is supported)`)
  if (interlace !== 0) throw new PngError('interlaced PNGs are not supported')
  const channels = CHANNELS_BY_COLOR_TYPE[colorType]
  if (channels === undefined) throw new PngError(`unsupported PNG colour type ${colorType}`)
  if (idatChunks.length === 0) throw new PngError('PNG has no IDAT chunks')

  let compressedLength = 0
  for (const chunk of idatChunks) compressedLength += chunk.length
  const compressed = new Uint8Array(compressedLength)
  let cursor = 0
  for (const chunk of idatChunks) {
    compressed.set(chunk, cursor)
    cursor += chunk.length
  }

  let inflated: Uint8Array
  try {
    inflated = new Uint8Array(inflateSync(compressed))
  } catch (error) {
    throw new PngError(`failed to inflate PNG data: ${(error as Error).message}`)
  }

  const bytesPerPixel = channels
  const stride = width * bytesPerPixel
  const expected = height * (stride + 1)
  if (inflated.length < expected) {
    throw new PngError(`PNG data too short: ${inflated.length} < ${expected} bytes`)
  }

  const out = new Uint8Array(height * stride)
  let src = 0
  let prevRow = -1
  for (let y = 0; y < height; y++) {
    const filter = inflated[src++]!
    const rowStart = y * stride
    const prevStart = prevRow >= 0 ? prevRow * stride : -1
    for (let x = 0; x < stride; x++) {
      const raw = inflated[src + x]!
      const left = x >= bytesPerPixel ? out[rowStart + x - bytesPerPixel]! : 0
      const up = prevStart >= 0 ? out[prevStart + x]! : 0
      const upLeft = prevStart >= 0 && x >= bytesPerPixel ? out[prevStart + x - bytesPerPixel]! : 0
      let value: number
      switch (filter) {
        case 0:
          value = raw
          break
        case 1:
          value = raw + left
          break
        case 2:
          value = raw + up
          break
        case 3:
          value = raw + ((left + up) >> 1)
          break
        case 4:
          value = raw + paeth(left, up, upLeft)
          break
        default:
          throw new PngError(`unsupported PNG scanline filter ${filter} on row ${y}`)
      }
      out[rowStart + x] = value & 0xff
    }
    src += stride
    prevRow = y
  }

  return { width, height, channels, data: out }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array(4)
  for (let i = 0; i < 4; i++) typeBytes[i] = type.charCodeAt(i)
  const out = new Uint8Array(12 + data.length)
  writeU32(out, 0, data.length)
  out.set(typeBytes, 4)
  out.set(data, 8)
  const crcInput = new Uint8Array(4 + data.length)
  crcInput.set(typeBytes, 0)
  crcInput.set(data, 4)
  writeU32(out, 8 + data.length, crc32(crcInput))
  return out
}

/** Encode 8-bit RGBA pixels (colour type 6) as a PNG. Used for diff artefacts. */
export function encodePngRgba(width: number, height: number, rgba: Uint8Array): Uint8Array {
  if (rgba.length !== width * height * 4) {
    throw new PngError(`RGBA buffer is ${rgba.length} bytes, expected ${width * height * 4}`)
  }
  const stride = width * 4
  const raw = new Uint8Array(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  }
  const compressed = new Uint8Array(deflateSync(raw))

  const ihdr = new Uint8Array(13)
  writeU32(ihdr, 0, width)
  writeU32(ihdr, 4, height)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const parts = [
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', new Uint8Array(0)),
  ]
  let total = 0
  for (const part of parts) total += part.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

export interface ImageDiffStats {
  width: number
  height: number
  dimensionMismatch: boolean
  comparedPixels: number
  diffPixels: number
  diffPercent: number
  maxChannelDelta: number
  meanAbsDelta: number
  /** Pixels whose max channel delta exceeds the tolerance. */
  tolerance: number
  boundingBox: { x: number; y: number; width: number; height: number } | null
  firstDiff: { x: number; y: number; expected: number[]; actual: number[] } | null
  identical: boolean
}

function pixelAt(image: DecodedPng, x: number, y: number): number[] {
  const start = (y * image.width + x) * image.channels
  return Array.from(image.data.subarray(start, start + image.channels))
}

/**
 * Compare two images pixel by pixel. Alpha is compared when both images carry
 * it; screenshots are opaque so RGB dominates.
 */
export function diffImages(expected: DecodedPng, actual: DecodedPng, tolerance = 0): ImageDiffStats {
  const base: ImageDiffStats = {
    width: expected.width,
    height: expected.height,
    dimensionMismatch: expected.width !== actual.width || expected.height !== actual.height,
    comparedPixels: 0,
    diffPixels: 0,
    diffPercent: 0,
    maxChannelDelta: 0,
    meanAbsDelta: 0,
    tolerance,
    boundingBox: null,
    firstDiff: null,
    identical: false,
  }
  if (base.dimensionMismatch) return base
  if (expected.channels !== actual.channels) {
    return { ...base, dimensionMismatch: true }
  }

  const { width, height, channels } = expected
  const total = width * height
  let diffPixels = 0
  let maxDelta = 0
  let sumDelta = 0
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const start = (y * width + x) * channels
      let pixelDelta = 0
      for (let c = 0; c < channels; c++) {
        const delta = Math.abs(expected.data[start + c]! - actual.data[start + c]!)
        if (delta > pixelDelta) pixelDelta = delta
        sumDelta += delta
      }
      if (pixelDelta > maxDelta) maxDelta = pixelDelta
      if (pixelDelta > tolerance) {
        diffPixels++
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
        if (base.firstDiff === null) {
          base.firstDiff = {
            x,
            y,
            expected: pixelAt(expected, x, y),
            actual: pixelAt(actual, x, y),
          }
        }
      }
    }
  }

  base.comparedPixels = total
  base.diffPixels = diffPixels
  base.diffPercent = total === 0 ? 0 : Math.round((diffPixels / total) * 100_000_000) / 1_000_000
  base.maxChannelDelta = maxDelta
  base.meanAbsDelta = total === 0 ? 0 : Math.round((sumDelta / (total * channels)) * 1000) / 1000
  base.identical = diffPixels === 0
  base.boundingBox =
    diffPixels === 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
  return base
}

/**
 * Render a diff heatmap: unchanged pixels dimmed greyscale, changed pixels red.
 * The dimensions of `expected` win; a dimension mismatch yields a red canvas.
 */
export function renderDiffImage(expected: DecodedPng, actual: DecodedPng, tolerance = 0): Uint8Array {
  const { width, height, channels } = expected
  const out = new Uint8Array(width * height * 4)
  const mismatch = expected.width !== actual.width || expected.height !== actual.height
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * channels
      const dst = (y * width + x) * 4
      let delta = 255
      if (!mismatch) {
        delta = 0
        for (let c = 0; c < channels; c++) {
          const d = Math.abs(expected.data[src + c]! - actual.data[src + c]!)
          if (d > delta) delta = d
        }
      }
      if (delta > tolerance) {
        out[dst] = 255
        out[dst + 1] = 0
        out[dst + 2] = 0
        out[dst + 3] = 255
      } else {
        const luma = Math.round(
          0.2126 * expected.data[src]! + 0.7152 * expected.data[src + 1]! + 0.0722 * expected.data[src + 2]!,
        )
        const dim = Math.round(luma * 0.25 + 191)
        out[dst] = dim
        out[dst + 1] = dim
        out[dst + 2] = dim
        out[dst + 3] = 255
      }
    }
  }
  return out
}
