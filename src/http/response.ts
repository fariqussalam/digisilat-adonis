export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'X-Download-Options': 'noopen',
  'X-XSS-Protection': '1; mode=block',
}

export function notFoundResponse(): Response {
  return new Response('Halaman tidak ditemukan.', { status: 404 })
}

export function internalServerErrorResponse(): Response {
  return new Response('Terjadi kesalahan pada server.', { status: 500 })
}

export function finalizeResponse(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value)
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
