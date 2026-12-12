/** Download response for a generated file: `Content-Disposition: attachment` with an ASCII fallback name. */


export function attachment(bytes: Uint8Array, filename: string, contentType: string): Response {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return new Response(bytes as BodyInit, { headers: {
    'content-type': contentType,
    'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'cache-control': 'no-store',
  } })
}
