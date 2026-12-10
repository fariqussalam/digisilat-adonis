/**
 * Export adapters (XLSX bracket, DOCX prints, PDF prints) — the three legacy
 * generated-file paths, kept behind small typed functions so phase 3/4/5
 * handlers only deal with HTTP concerns.
 */
export * from './filenames'
export * from './xlsx'
export * from './docx'
export * from './pdf'
