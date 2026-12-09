/** HTML `pattern` attribute (implicitly anchored); uppercase is accepted because submit lowercases the slug. */
export const TENANT_SLUG_INPUT_PATTERN = '[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*'

/** Same pattern as CreatePlatformTenantDto.slug in core-api. */
const TENANT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }

export function isValidTenantSlug(slug: string): boolean {
  return TENANT_SLUG_PATTERN.test(slug)
}

/** Suggests a slug from a tenant name: lowercase, umlauts transliterated, other characters become "-". */
export function slugifyTenantName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[äöüß]/g, (char) => UMLAUTS[char])
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
