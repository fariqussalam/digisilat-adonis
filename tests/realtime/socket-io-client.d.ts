/**
 * Minimal ambient typings for `socket.io-client@4.1.3`.
 *
 * The pinned client package predates the `types` condition in its `package.json`
 * `exports` map, so TypeScript with `moduleResolution: "bundler"` cannot find
 * `build/index.d.ts` even though it is shipped. Declaring the small surface the
 * realtime tests use keeps the test files strictly typed without touching
 * `package.json` or `node_modules`.
 */
declare module 'socket.io-client' {
  export interface ManagerOptions {
    reconnection?: boolean
    timeout?: number
    forceNew?: boolean
    transports?: Array<'polling' | 'websocket'>
    [key: string]: unknown
  }

  export interface SocketOptions {
    query?: Record<string, string | number | undefined>
    [key: string]: unknown
  }

  export interface Socket {
    readonly id?: string
    readonly connected: boolean
    on(event: string, listener: (...args: any[]) => void): this
    once(event: string, listener: (...args: any[]) => void): this
    off(event: string, listener?: (...args: any[]) => void): this
    emit(event: string, ...args: any[]): this
    close(): this
  }

  export function io(url?: string, options?: Partial<ManagerOptions & SocketOptions>): Socket
}
