import { basename, join } from 'node:path'

// The arena still uses Bootstrap 3 panels and scoring controls. Keep its CSS
// separate from the admin pages, including when navigating between layouts.
export async function buildStyles() {
  const result = await Bun.build({
    entrypoints: ['admin', 'live'].map(name => join(import.meta.dir, '../../web/src/styles', name + '.css')),
    minify: true,
  })
  if (!result.success) throw new AggregateError(result.logs, 'Failed to bundle styles')
  return new Map(result.outputs.map(file => ['/css/' + basename(file.path), file]))
}
