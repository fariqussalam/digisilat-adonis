import { Server as Engine } from '@socket.io/bun-engine'
import { Server } from 'socket.io'
import type { Db } from '../db/client'
import { registerLiveNamespace, type LiveV2Options } from './v2/index'

export interface CreateRealtimeOptions {
  path?: string
  database?: Db
  live?: LiveV2Options
}

export type Realtime = ReturnType<typeof createRealtime>

export function createRealtime(opts: CreateRealtimeOptions = {}) {
  const io = new Server()
  const engine = new Engine({ path: opts.path ?? '/socket.io/' })
  io.bind(engine)
  const live = registerLiveNamespace(io, {
    ...opts.live,
    database: opts.live?.database ?? opts.database,
  })
  return { io, handler: engine.handler(), shutdown: () => live.shutdown() }
}

export type { LiveNamespaceHandle, LiveV2Options } from './v2/index'
export { broadcastMatchState, registerLiveNamespace } from './v2/index'
export {
  mintLiveToken,
  verifyLiveToken,
  type MintedLiveToken,
  type MintLiveTokenInput,
} from './v2/token'
