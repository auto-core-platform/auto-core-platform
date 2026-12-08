import { describe, expect, it } from 'vitest'
import { isValidTenantSlug, slugifyTenantName } from './tenant-slug'

describe('slugifyTenantName', () => {
  it('suggests a slug incl. legal form', () => {
    expect(slugifyTenantName('Autohaus Gruber GmbH')).toBe('autohaus-gruber-gmbh')
  })

  it('transliterates umlauts and sharp s', () => {
    expect(slugifyTenantName('Autohaus Müller')).toBe('autohaus-mueller')
    expect(slugifyTenantName('Größe Äpfel Öl')).toBe('groesse-aepfel-oel')
  })

  it('collapses special characters and trims dashes', () => {
    expect(slugifyTenantName('  Auto & Co. -- Süd!  ')).toBe('auto-co-sued')
    expect(slugifyTenantName('Café')).toBe('cafe')
    expect(slugifyTenantName('***')).toBe('')
  })
})

describe('isValidTenantSlug', () => {
  it('accepts a-z, 0-9 and single dashes only', () => {
    expect(isValidTenantSlug('autohaus-gruber-2')).toBe(true)
    expect(isValidTenantSlug('autohaus gruber')).toBe(false)
    expect(isValidTenantSlug('Autohaus')).toBe(false)
    expect(isValidTenantSlug('müller')).toBe(false)
    expect(isValidTenantSlug('a--b')).toBe(false)
    expect(isValidTenantSlug('-a')).toBe(false)
    expect(isValidTenantSlug('')).toBe(false)
  })
})
