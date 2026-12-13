import { Server as Engine } from '@socket.io/bun-engine'
import { Server } from 'socket.io'
import type { Db } from '../db/client'
import { registerLiveNamespace, type LiveOptions } from './router'

export type Realtime = ReturnType<typeof createRealtime>

export function createRealtime(opts: { path?: string; database?: Db; live?: LiveOptions } = {}) {
  const io = new Server()
  const engine = new Engine({ path: opts.path ?? '/socket.io/' })
  io.bind(engine)
  const live = registerLiveNamespace(io, { ...opts.live, database: opts.live?.database ?? opts.database })
  return { io, handler: engine.handler(), shutdown: () => live.shutdown() }
}
