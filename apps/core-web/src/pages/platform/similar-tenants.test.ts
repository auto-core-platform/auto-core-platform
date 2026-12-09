import { describe, expect, it } from 'vitest'

import type { PlatformTenant } from '@/api/platform-tenants'
import { findSimilarTenants } from './similar-tenants'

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
