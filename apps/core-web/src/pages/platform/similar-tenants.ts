import type { PlatformTenant } from '@/api/platform-tenants'

const LEGAL_FORMS = new Set(['gmbh', 'ag', 'kg', 'ug', 'ohg', 'gbr', 'mbh', 'ek', 'co', 'und', 'ltd', 'llc', 'inc'])

/** Name without legal form, case, diacritics and punctuation, so "Autohaus Gruber GmbH" equals "autohaus gruber". */
function normalizeTenantName(name: string) {
  const words = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((word) => word && !LEGAL_FORMS.has(word))
  return words.join(' ')
}

export function findSimilarTenants(tenants: PlatformTenant[], name: string) {
  const wanted = normalizeTenantName(name)
  if (!wanted) return []
  return tenants.filter((tenant) => normalizeTenantName(tenant.name) === wanted)
}
