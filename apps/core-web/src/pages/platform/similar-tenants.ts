import * as React from 'react'

import { fetchPlatformTenants, type PlatformTenant } from '@/api/platform-tenants'

const LEGAL_FORMS = new Set(['gmbh', 'ag', 'kg', 'ug', 'ohg', 'gbr', 'mbh', 'ek', 'co', 'und', 'ltd', 'llc', 'inc'])

/** Name without legal form, case, diacritics and punctuation, so "Autohaus Gruber GmbH" equals "autohaus gruber". */
function normalizeTenantName(name: string) {
  const words = name
    .replace(/ß/g, 'ss')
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

/** Holds the similar tenants found for the checked name; `confirmThen` runs the action unless similar tenants need a confirmation first. */
/** Candidates come from the API (not from the visible table page): search by the leading ASCII run of the name, all statuses. */
export async function fetchSimilarTenants(name: string) {
  const prefix = name.trim().match(/^[A-Za-z0-9]+/)?.[0]
  const response = await fetchPlatformTenants({
    search: prefix && prefix.length >= 2 ? prefix : undefined,
    includeInactive: true,
    limit: 100,
  })
  return findSimilarTenants(response.data, name)
}

export function useSimilarTenantGuard(currentName: string) {
  const [found, setFound] = React.useState<{ name: string; tenants: PlatformTenant[] }>({ name: '', tenants: [] })
  const similarTenants = found.name === currentName ? found.tenants : []
  const clear = React.useCallback(() => setFound({ name: '', tenants: [] }), [])
  const confirmThen = async (action: () => Promise<void>) => {
    const similar = similarTenants.length > 0 ? [] : await fetchSimilarTenants(currentName)
    if (similar.length === 0) return action()
    setFound({ name: currentName, tenants: similar })
  }
  return { similarTenants, clear, confirmThen }
}
