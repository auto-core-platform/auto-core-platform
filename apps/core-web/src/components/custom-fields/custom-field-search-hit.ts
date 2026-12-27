import type { CustomFieldDefinition } from '@/api/custom-fields'

/** "Label: value" of the first searchable field containing the term, to show why a row was found (AUT-3527). */
export function customFieldSearchHit(
  definitions: readonly CustomFieldDefinition[],
  values: Record<string, unknown> | undefined,
  search: string | undefined,
): string | undefined {
  const term = search?.trim().toLowerCase()
  if (!term || !values) return undefined
  for (const definition of definitions) {
    if (!definition.searchable || definition.archived) continue
    const value = values[definition.key]
    if (typeof value === 'string' && value.toLowerCase().includes(term)) return `${definition.label}: ${value}`
  }
  return undefined
}
