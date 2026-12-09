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

const LOOKUP_PAGE_SIZE = 100
const LOOKUP_MAX_PAGES = 20

/**
 * The server search is a plain `contains`, so it needs an exact fragment: the longest ASCII run of the name's
 * words (legal forms excluded). "Müller" and "Muller" both contain "ller", so accents do not hide a duplicate.
 */
function pickSearchToken(name: string) {
  const runs = name
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => !LEGAL_FORMS.has(word.toLowerCase()))
    .flatMap((word) => word.match(/[A-Za-z0-9]+/g) ?? [])
    .filter((run) => run.length >= 2)
  return runs.sort((a, b) => b.length - a.length)[0]
}

/** Candidates come from the API (not from the visible table page): all pages of the token search, all statuses. */
export async function fetchSimilarTenants(name: string) {
  const search = pickSearchToken(name)
  const found: PlatformTenant[] = []
  for (let page = 1; page <= LOOKUP_MAX_PAGES; page += 1) {
    const response = await fetchPlatformTenants({ search, includeInactive: true, page, limit: LOOKUP_PAGE_SIZE })
    found.push(...findSimilarTenants(response.data, name))
    if (page >= response.meta.totalPages) break
  }
  return found
}

/** Holds the similar tenants found for the checked name; `confirmThen` runs the action unless similar tenants need a confirmation first. */
export function useSimilarTenantGuard(currentName: string) {
  const [found, setFound] = React.useState<{ name: string; tenants: PlatformTenant[] }>({ name: '', tenants: [] })
  const [checking, setChecking] = React.useState(false)
  const similarTenants = found.name === currentName ? found.tenants : []
  const clear = React.useCallback(() => setFound({ name: '', tenants: [] }), [])
  const lookup = async () => {
    setChecking(true)
    try {
      return await fetchSimilarTenants(currentName)
    } catch {
      return [] // a failed lookup must not block creating the tenant
    } finally {
      setChecking(false)
    }
  }
  const confirmThen = async (action: () => Promise<void>) => {
    if (checking) return
    const similar = similarTenants.length > 0 ? [] : await lookup()
    if (similar.length === 0) return action()
    setFound({ name: currentName, tenants: similar })
  }
  return { similarTenants, checking, clear, confirmThen }
}
