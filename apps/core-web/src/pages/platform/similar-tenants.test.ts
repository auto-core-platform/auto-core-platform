import { describe, expect, it, vi } from 'vitest'

import { fetchPlatformTenants, type PlatformTenant } from '@/api/platform-tenants'
import { fetchSimilarTenants, findSimilarTenants } from './similar-tenants'

vi.mock('@/api/platform-tenants', () => ({ fetchPlatformTenants: vi.fn() }))

function tenant(name: string): PlatformTenant {
  return { id: name, name, slug: name, isActive: true, memberCount: 0 } as PlatformTenant
}

describe('findSimilarTenants', () => {
  it.each([
    ['Autohaus Gruber GmbH', 'autohaus gruber'],
    ['Autohaus Gruber GmbH', 'AUTOHAUS GRUBER'],
    ['Gruber AG', 'Gruber KG'],
    ['Gruber UG', 'Gruber'],
    ['Müller & Söhne GmbH', 'Muller und Sohne'],
    ['Autohaus-Gruber, GmbH.', 'Autohaus Gruber'],
    ['Straße Auto', 'Strasse Auto'],
  ])('matches "%s" with "%s"', (existing, typed) => {
    expect(findSimilarTenants([tenant(existing)], typed)).toHaveLength(1)
  })

  it.each([
    ['Autohaus Gruber GmbH', 'Autohaus Huber GmbH'],
    ['Autohaus Gruber GmbH', 'Autohaus Gruber Süd'],
    ['Gruber', 'Gruber Gruber'],
  ])('does not match "%s" with "%s"', (existing, typed) => {
    expect(findSimilarTenants([tenant(existing)], typed)).toEqual([])
  })

  it.each(['GmbH', '  ', '& .'])('finds nothing for a name that is empty after normalising: "%s"', (typed) => {
    expect(findSimilarTenants([tenant('GmbH'), tenant('')], typed)).toEqual([])
  })
})

describe('fetchSimilarTenants', () => {
  it('asks the API, so a similar tenant outside the visible table page is still found', async () => {
    vi.mocked(fetchPlatformTenants).mockResolvedValue({
      data: [tenant('Autohaus Gruber GmbH'), tenant('Autohaus Gruber Süd')],
      meta: { total: 2, page: 1, limit: 100, totalPages: 1 },
    })

    const similar = await fetchSimilarTenants('Autohaus Gruber')

    expect(fetchPlatformTenants).toHaveBeenCalledWith({ search: 'Autohaus', includeInactive: true, limit: 100 })
    expect(similar.map((row) => row.name)).toEqual(['Autohaus Gruber GmbH'])
  })
})
