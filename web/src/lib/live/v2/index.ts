/**
 * Public surface of the realtime v2 client core (`web/src/lib/live/v2`).
 *
 * Screens import from here:
 * - `useLiveMatch` for new tanding/seni screens;
 * - `useLiveLegacySocket` as a drop-in while a screen still speaks v1 names;
 * - the pure helpers (`createOutbox`, reducer selectors, token cache) for tests
 *   and for the rare screen that needs lower-level control.
 *
 * The v1 modules (`../socket`, `../events`, `../timer`, …) stay untouched until
 * every screen is migrated (docs/REALTIME_V2.md §8).
 */
export * from './token'
export * from './socket'
export * from './outbox'
export * from './state'
export * from './use-live-match'
export * from './legacy-adapter'
