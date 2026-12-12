/**
 * Realtime v2 protocol layer (public surface).
 *
 * `registerLiveNamespace(io, options)` attaches the `/live` namespace to an
 * already-bound Socket.IO server; `createRealtime()` calls it automatically.
 * Tokens are minted by `src/handlers/live_token_get_handler.ts` through `token.ts`.
 *
 * Contract: `shared/live-v2.ts` · design: `docs/REALTIME_V2.md`.
 */
export {
  registerLiveNamespace,
  type LiveNamespaceHandle,
  type LiveV2Options,
} from './router'
export {
  liveTokenClaimsSchema,
  mintLiveToken,
  signLiveTokenPayload,
  verifyLiveToken,
  type MintLiveTokenInput,
  type MintLiveTokenOptions,
  type MintedLiveToken,
} from './token'
export {
  emptyLiveTimer,
  liveMatchRoom,
  liveRoleRoom,
  liveTimerMode,
  readCurrentLiveState,
  readLivePayload,
  readLiveState,
  readLiveTimer,
} from './state'
export {
  bindLiveNamespace,
  broadcastMatchState,
  unbindLiveNamespace,
  type LiveTimerState,
} from './broadcast'
export {
  createLiveDedupe,
  liveDedupeKey,
  type LiveDedupe,
  type LiveDedupeEntry,
  type LiveDedupeIdentity,
  type LiveDedupeReservation,
} from './dedupe'
export { createLiveTokenBucket, type LiveTokenBucket } from './rate-limit'
export { collectLivePresence, type PresenceSocket } from './presence'
