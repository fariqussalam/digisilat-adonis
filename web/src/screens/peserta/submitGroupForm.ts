import { getCsrfToken } from '../../lib/mutations'

/**
 * Submit a legacy form with **repeated** field names.
 *
 * The bulk-add pages post one `nama` + one `kelas`/`kategori` field per row
 * (the legacy Mustache rows append inputs with the same `name`). The shared
 * `submitLegacyForm` helper takes a `Record<string, LegacyValue>`, which cannot
 * express an ordered repetition, so this local helper builds the same hidden
 * form from explicit `[name, value]` entries and appends `_csrf` exactly like
 * the shared helper does. The browser then follows the handler's 302, exactly
 * as `form.submit()` did on the Edge page.
 */
export async function submitGroupForm(
  url: string,
  fields: ReadonlyArray<readonly [name: string, value: string]>,
): Promise<void> {
  const token = await getCsrfToken()

  const form = document.createElement('form')
  form.method = 'post'
  form.action = url
  form.style.display = 'none'

  const appendHidden = (name: string, value: string) => {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = value
    form.appendChild(input)
  }

  for (const [name, value] of fields) appendHidden(name, value)
  appendHidden('_csrf', token)

  document.body.appendChild(form)
  form.submit()
  form.remove()
}
