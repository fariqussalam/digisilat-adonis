import templates from '../../public/template-bagan.json'
import { settings } from './schema'
import type { Db } from './client'

// The reference app uses its stored templates through 19 entrants. Larger
// brackets use the domain's seeded fallback, even if the gallery has more.
export const bracketTemplates = JSON.stringify({
  brackets: Object.fromEntries(Object.entries(templates.brackets).filter(([n]) => Number(n) <= 19)),
})

export function ensureBracketTemplates(database: Db) {
  database.insert(settings).values({
    setting_type: 'TEMPLATE_BAGAN',
    setting_value: bracketTemplates,
  }).onConflictDoNothing().run()
}
