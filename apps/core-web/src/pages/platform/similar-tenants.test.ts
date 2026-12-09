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

const page = (rows: PlatformTenant[], pageNo: number, totalPages: number) => ({
  data: rows,
  meta: { total: rows.length, page: pageNo, limit: 100, totalPages },
})

describe('fetchSimilarTenants', () => {
  it('asks the API, so a similar tenant outside the visible table page is still found', async () => {
    vi.mocked(fetchPlatformTenants).mockResolvedValue(
      page([tenant('Autohaus Gruber GmbH'), tenant('Autohaus Gruber Süd')], 1, 1),
    )

    const similar = await fetchSimilarTenants('Autohaus Gruber')

    expect(fetchPlatformTenants).toHaveBeenCalledWith({ search: 'Autohaus', includeInactive: true, page: 1, limit: 100 })
    expect(similar.map((row) => row.name)).toEqual(['Autohaus Gruber GmbH'])
  })

  it('keeps paging until the duplicate beyond the first 100 matches is found', async () => {
    vi.mocked(fetchPlatformTenants)
      .mockResolvedValueOnce(page([tenant('Autohaus Alpha')], 1, 2))
      .mockResolvedValueOnce(page([tenant('Autohaus Gruber GmbH')], 2, 2))

    const similar = await fetchSimilarTenants('Autohaus Gruber')

    expect(vi.mocked(fetchPlatformTenants).mock.calls.at(-1)?.[0]).toMatchObject({ page: 2 })
    expect(similar.map((row) => row.name)).toEqual(['Autohaus Gruber GmbH'])
  })

  it('searches an ASCII fragment for names with umlauts, so Muller finds Müller', async () => {
    vi.mocked(fetchPlatformTenants).mockResolvedValue(page([tenant('Muller GmbH')], 1, 1))

    const similar = await fetchSimilarTenants('Müller GmbH')

    expect(fetchPlatformTenants).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'ller' }))
    expect(similar).toHaveLength(1)
    await fetchSimilarTenants('Öztürk')
    expect(fetchPlatformTenants).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'zt' }))
  })
})
