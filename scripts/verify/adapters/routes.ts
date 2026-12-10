/**
 * Route-manifest adapter for `http-parity.ts --all` (P6 acceptance sweep).
 *
 * The manifest (`src/routes/manifest.ts`) is the frozen 73-route contract,
 * generated from `legacy/start/routes.js`. Like the services adapter, this is a
 * deliberate, isolated import point so the verify harness never reaches into
 * application modules directly. Import is lazy: a missing/broken manifest is a
 * setup error with a clear message, not a crash at module load.
 */

import { join } from 'node:path'
import { REPO_ROOT } from '../lib/fixtures'

export interface ManifestRoute {
  method: 'GET' | 'POST'
  path: string
  handler?: string
  source?: string
}

export async function loadRouteManifest(): Promise<ManifestRoute[]> {
  const path = join(REPO_ROOT, 'src/routes/manifest.ts')
  if (!(await Bun.file(path).exists())) {
    throw new Error(`route manifest not found: ${path}`)
  }
  let mod: { routes?: unknown }
  try {
    mod = (await import(path)) as { routes?: unknown }
  } catch (error) {
    throw new Error(`cannot import route manifest ${path}: ${(error as Error).message}`)
  }
  if (!Array.isArray(mod.routes)) {
    throw new Error(`${path}: "routes" is not an array`)
  }
  const routes: ManifestRoute[] = []
  for (const entry of mod.routes) {
    if (entry === null || typeof entry !== 'object') continue
    const route = entry as Record<string, unknown>
    if (typeof route.path !== 'string' || (route.method !== 'GET' && route.method !== 'POST')) continue
    routes.push({
      method: route.method,
      path: route.path,
      handler: typeof route.handler === 'string' ? route.handler : undefined,
      source: typeof route.source === 'string' ? route.source : undefined,
    })
  }
  if (routes.length === 0) throw new Error(`${path}: no valid routes`)
  return routes
}
