export function isSameOriginRequest(request: Request): boolean {
  let expectedOrigin: string
  try {
    expectedOrigin = new URL(request.url).origin
  } catch {
    return false
  }

  const site = request.headers.get('sec-fetch-site')?.toLowerCase()
  if (site) {
    if (site !== 'same-origin' && site !== 'none') return false
  }

  const origin = request.headers.get('origin')
  if (origin && origin !== 'null') {
    return origin === expectedOrigin
  }

  const referer = request.headers.get('referer')
  if (referer) {
    try {
      return new URL(referer).origin === expectedOrigin
    } catch {
      return false
    }
  }

  return true
}
