'use strict'
/*
 * capture-sockets.js - exercise the legacy socket.io server (start/socket.js)
 * and record request/response payloads as golden fixtures.
 *
 * Run inside the harness container with the app running on 127.0.0.1:3333:
 *   node /harness/capture-sockets.js /out
 *
 * Every scenario opens a fresh socket, emits one event and waits for the
 * server's room broadcast. Fixtures are written to /out/socket/<name>.json:
 *   { query, emit: {event,payload}, receive: {event,payload}, extra? }
 *
 * Mutating scenarios (kontrol-ronde, input-skor) run against the throwaway DB
 * copy created by scripts/legacy-harness/entrypoint.sh, so they never touch
 * the committed database. Timestamps written during capture are masked to
 * __CAPTURE_TIME__ so the fixtures stay byte-stable across runs.
 */
const fs = require('fs')
const path = require('path')

const OUT_ROOT = process.argv[2] || '/out'
const DEPS = process.env.LEGACY_HARNESS_DEPS || '/opt/harness-deps/node_modules'
const HOST = process.env.LEGACY_CAPTURE_HOST || '127.0.0.1'
const PORT = Number(process.env.LEGACY_CAPTURE_PORT || 3333)
const { io } = require(path.join(DEPS, 'socket.io-client'))

const DEFAULT_TIMEOUT = 10000

function maskVolatile (value) {
  if (typeof value === 'string') {
    // Timestamps produced during capture (years 2025-2039); seeded 2021 values
    // are left intact because they are part of the fixture.
    return /^20(2[5-9]|[3-9]\d)-\d\d-\d\d[T ]/.test(value) ? '__CAPTURE_TIME__' : value
  }
  if (Array.isArray(value)) return value.map(maskVolatile)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value)) out[key] = maskVolatile(value[key])
    return out
  }
  return value
}

function connect (query) {
  return io('http://' + HOST + ':' + PORT, {
    query,
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    timeout: 5000
  })
}

function withTimeout (promise, ms, label) {
  let timer
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('timeout waiting for ' + label)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

async function runScenario (scenario) {
  const socket = connect(scenario.query)
  try {
    await withTimeout(
      new Promise((resolve, reject) => {
        socket.once('connect', resolve)
        socket.once('connect_error', reject)
      }),
      DEFAULT_TIMEOUT,
      'socket connect'
    )

    const received = withTimeout(
      new Promise((resolve) => {
        socket.once(scenario.expectEvent, (...args) => resolve(args))
      }),
      DEFAULT_TIMEOUT,
      scenario.expectEvent
    )

    socket.emit(scenario.emit.event, scenario.emit.payload)
    const args = await received
    return {
      query: scenario.query,
      emit: {
        event: scenario.emit.event,
        payload: maskVolatile(scenario.emit.payload)
      },
      receive: {
        event: scenario.expectEvent,
        // Most handlers emit a single object; some emit scalars / no argument.
        payload: args.length === 0 ? null : maskVolatile(args.length === 1 ? args[0] : args)
      }
    }
  } finally {
    socket.close()
  }
}

/*
 * refresh-pertandingan broadcasts 'refresh' to every room whose name contains
 * the active pertandingan id. It needs a second client to observe the
 * broadcast, so it is a bespoke scenario rather than a single emit/receive.
 */
async function runRefreshScenario () {
  const listener = connect({ type: 'tanding', pertandinganId: '13' })
  const trigger = connect({ type: 'tanding', pertandinganId: '9999' })
  try {
    await withTimeout(
      Promise.all([
        new Promise((resolve, reject) => {
          listener.once('connect', resolve)
          listener.once('connect_error', reject)
        }),
        new Promise((resolve, reject) => {
          trigger.once('connect', resolve)
          trigger.once('connect_error', reject)
        })
      ]),
      DEFAULT_TIMEOUT,
      'socket connect (refresh)'
    )

    const refreshReceived = new Promise((resolve) => {
      listener.once('refresh', (...args) => resolve(args))
    })
    trigger.emit('refresh-pertandingan', 13)
    const args = await withTimeout(refreshReceived, DEFAULT_TIMEOUT, 'refresh')

    return {
      query: { listener: { type: 'tanding', pertandinganId: '13' }, trigger: { type: 'tanding', pertandinganId: '9999' } },
      emit: { event: 'refresh-pertandingan', payload: 13 },
      receive: { event: 'refresh', payload: args.length === 0 ? null : args }
    }
  } finally {
    listener.close()
    trigger.close()
  }
}

const SCENARIOS = [
  {
    name: 'tanding-get-data',
    query: { type: 'tanding', pertandinganId: '13' },
    emit: { event: 'get-data-pertandingan', payload: { pertandinganId: 13 } },
    expectEvent: 'data-pertandingan'
  },
  {
    name: 'tanding-timer-command',
    query: { type: 'tanding', pertandinganId: '13' },
    emit: {
      event: 'timer-command',
      payload: { pertandinganId: 13, command: 'START', ronde: 1, durasi: 180 }
    },
    expectEvent: 'timer-command'
  },
  {
    name: 'tanding-kontrol-ronde',
    query: { type: 'tanding', pertandinganId: '13' },
    emit: { event: 'kontrol-ronde', payload: { pertandinganId: 13, ronde: 2 } },
    expectEvent: 'kontrol-ronde'
  },
  {
    name: 'tanding-input-skor',
    query: { type: 'tanding', pertandinganId: '13' },
    emit: {
      event: 'input-skor',
      payload: { pertandinganId: 13, nomorJuri: 1, nilai: { sudut: 'merah', nilai: 1, ronde: 1 } }
    },
    expectEvent: 'data-pertandingan'
  },
  {
    name: 'seni-get-data',
    query: { type: 'seni', pertandinganId: '5' },
    emit: { event: 'get-data-pertandingan-seni', payload: { pertandinganId: 5 } },
    expectEvent: 'data-pertandingan-seni'
  }
]

async function main () {
  const socketDir = path.join(OUT_ROOT, 'socket')
  fs.rmSync(socketDir, { recursive: true, force: true })
  fs.mkdirSync(socketDir, { recursive: true })

  const summary = []
  const failures = []

  for (const scenario of SCENARIOS) {
    process.stdout.write('[capture-sockets] ' + scenario.name + ' ... ')
    try {
      const fixture = await runScenario(scenario)
      fs.writeFileSync(path.join(socketDir, scenario.name + '.json'), JSON.stringify(fixture, null, 2) + '\n')
      summary.push({ name: scenario.name, emit: scenario.emit.event, receive: scenario.expectEvent })
      console.log('ok')
    } catch (error) {
      console.log('ERROR ' + error.message)
      failures.push({ name: scenario.name, error: error.message })
    }
  }

  process.stdout.write('[capture-sockets] tanding-refresh-pertandingan ... ')
  try {
    const fixture = await runRefreshScenario()
    fs.writeFileSync(path.join(socketDir, 'tanding-refresh-pertandingan.json'), JSON.stringify(fixture, null, 2) + '\n')
    summary.push({ name: 'tanding-refresh-pertandingan', emit: 'refresh-pertandingan', receive: 'refresh' })
    console.log('ok')
  } catch (error) {
    console.log('ERROR ' + error.message)
    failures.push({ name: 'tanding-refresh-pertandingan', error: error.message })
  }

  fs.writeFileSync(
    path.join(socketDir, '_index.json'),
    JSON.stringify(summary.sort((a, b) => a.name.localeCompare(b.name)), null, 2) + '\n'
  )

  if (failures.length) {
    console.error('[capture-sockets] FAILURES: ' + JSON.stringify(failures, null, 2))
    process.exit(1)
  }
  console.log('[capture-sockets] captured ' + summary.length + ' scenarios -> ' + socketDir)
}

main().catch((error) => {
  console.error('[capture-sockets] fatal:', error)
  process.exit(1)
})
