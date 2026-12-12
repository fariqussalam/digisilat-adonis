import { startNative } from '../../src/native'

export async function startTestServer() {
  const started = await startNative({ hostname: '127.0.0.1', port: 0, realtime: false })
  return { started, baseUrl: `http://127.0.0.1:${started.server.port}` }
}
export type TestServer = Awaited<ReturnType<typeof startTestServer>>
