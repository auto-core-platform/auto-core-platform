import * as React from 'react'

import type { PlatformTenant } from '@/api/platform-tenants'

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
export function useSimilarTenantGuard(tenants: PlatformTenant[], currentName: string) {
  const [found, setFound] = React.useState<{ name: string; tenants: PlatformTenant[] }>({ name: '', tenants: [] })
  const similarTenants = found.name === currentName ? found.tenants : []
  const clear = React.useCallback(() => setFound({ name: '', tenants: [] }), [])
  const confirmThen = async (action: () => Promise<void>) => {
    const similar = similarTenants.length > 0 ? [] : findSimilarTenants(tenants, currentName)
    if (similar.length === 0) return action()
    setFound({ name: currentName, tenants: similar })
  }
  return { similarTenants, clear, confirmThen }
}
