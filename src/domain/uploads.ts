import { randomInt } from 'node:crypto'

/**
 * `short-uuid` default alphabet (58 characters; no `0`, `O`, `I`, `l`).
 * Matching it keeps generated names indistinguishable from legacy uploads.
 */
export const SHORT_UUID_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** `short().new().substring(0, 12)` equivalent: 12 chars, cryptographically random. */
export function shortUuid(length = 12): string {
  let id = ''
  for (let i = 0; i < length; i++) {
    id += SHORT_UUID_ALPHABET[randomInt(SHORT_UUID_ALPHABET.length)]
  }
  return id
}
