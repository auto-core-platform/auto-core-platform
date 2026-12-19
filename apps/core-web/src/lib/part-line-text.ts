/** Leading "N/A · " that older part lines stored when the catalog had no brand. */
const LEADING_NO_BRAND = /^N\/A · /

/** "Brand · Description", or only the description when the part has no brand. */
export function partBrandDescription(brand: string | null | undefined, description: string): string {
  return brand ? `${brand} · ${description}` : description
}

/** Display text of a saved line: drops only a leading "N/A · " (stored data stays untouched). */
export function stripLeadingNoBrand(description: string): string {
  return description.replace(LEADING_NO_BRAND, '')
}
