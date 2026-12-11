/**
 * Shared tanding live-screen client modules.
 *
 * `live-seni` keeps its own local hooks, so everything here is tanding-specific
 * today but lives in `lib/live` because the socket/timer primitives are shared
 * infrastructure (spec §2.3).
 */
export * from './socket'
export * from './match-state'
export * from './timer'
export * from './events'
export * from './loader'
export * from './mutations'
