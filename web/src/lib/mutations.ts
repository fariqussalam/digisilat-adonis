import { CSRF_ENDPOINT } from '../api'

/** Values accepted by the legacy form routes. */
export type LegacyValue = string | number | boolean | null | undefined

let cachedToken: string | null = null
let pending: Promise<string> | null = null

/**
 * Fetch (and cache) the CSRF token. The token is paired with the signed
 * `csrf-secret` cookie, so it survives until the cookie changes; every mutation
 * helper calls this and appends `_csrf`, exactly like the Edge forms did.
 */
export async function getCsrfToken(force = false): Promise<string> {
  if (cachedToken && !force) return cachedToken
  if (pending && !force) return pending

  pending = (async () => {
    const response = await fetch(CSRF_ENDPOINT, { headers: { accept: 'application/json' } })
    if (!response.ok) {
      throw new Error(`Gagal memuat token keamanan (HTTP ${response.status}).`)
    }
    const payload = (await response.json()) as { data?: { token?: string } }
    const token = payload.data?.token
    if (!token) throw new Error('Respons token keamanan tidak valid.')
    cachedToken = token
    return token
  })()

  try {
    return await pending
  } finally {
    pending = null
  }
}

/** Forget the cached token (used after a 403 so a retry fetches a fresh one). */
export function resetCsrfToken(): void {
  cachedToken = null
}

function appendFields(target: URLSearchParams | FormData, fields: Record<string, LegacyValue>): void {
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue
    target.append(key, String(value))
  }
}

/**
 * POST a legacy urlencoded form and return the JSON answer.
 * Used for endpoints the legacy jQuery called with `$.ajax` (kategori CRUD,
 * undian draw, schedule updates). Throws on non-2xx with the server message.
 */
export async function postLegacyJson(
  url: string,
  fields: Record<string, LegacyValue> = {},
  init: { signal?: AbortSignal } = {},
): Promise<unknown> {
  const token = await getCsrfToken()
  const body = new URLSearchParams()
  appendFields(body, fields)
  body.append('_csrf', token)

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
      'x-csrf-token': token,
      accept: 'application/json',
    },
    body,
    signal: init.signal,
  })

  const contentType = response.headers.get('content-type') ?? ''
  const payload: unknown = contentType.includes('application/json') ? await response.json() : null

  if (!response.ok) {
    if (response.status === 403) resetCsrfToken()
    const message =
      (payload as { message?: string } | null)?.message ??
      (payload as { error?: { message?: string } } | null)?.error?.message ??
      `Permintaan gagal (HTTP ${response.status}).`
    throw new Error(message)
  }

  return payload
}

/**
 * POST a full form the way the Edge page did: the browser navigates to the
 * handler's 302 target, so the next React route remounts with fresh data.
 * Use this for create/update/delete flows whose answer is a redirect.
 */
export async function submitLegacyForm(
  url: string,
  fields: Record<string, LegacyValue>,
  options: { target?: string; confirmMessage?: string } = {},
): Promise<void> {
  if (options.confirmMessage && !window.confirm(options.confirmMessage)) return

  const token = await getCsrfToken()
  const form = document.createElement('form')
  form.method = 'post'
  form.action = url
  form.style.display = 'none'
  if (options.target) form.target = options.target

  const appendHidden = (name: string, value: string) => {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = value
    form.appendChild(input)
  }

  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue
    appendHidden(key, String(value))
  }
  appendHidden('_csrf', token)

  document.body.appendChild(form)
  form.submit()
  form.remove()
}

/**
 * POST multipart data (logo upload) and follow the response. The legacy save
 * handlers redirect to the list, so a full navigation is the correct outcome.
 */
export async function submitMultipartForm(
  url: string,
  fields: Record<string, LegacyValue | File | Blob>,
  options: { confirmMessage?: string } = {},
): Promise<void> {
  if (options.confirmMessage && !window.confirm(options.confirmMessage)) return

  const token = await getCsrfToken()
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue
    if (value instanceof Blob) body.append(key, value)
    else body.append(key, String(value))
  }
  body.append('_csrf', token)

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'x-csrf-token': token },
    body,
    redirect: 'follow',
  })

  if (!response.ok) {
    if (response.status === 403) resetCsrfToken()
    throw new Error(`Gagal menyimpan (HTTP ${response.status}).`)
  }

  // The handler redirected to a page; reload it so React renders the result.
  window.location.assign(response.url || '/tournament')
}
