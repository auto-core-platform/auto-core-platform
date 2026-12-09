import { describe, expect, it } from 'vitest'
import { isValidTenantSlug, slugifyTenantName } from './tenant-slug'

describe('slugifyTenantName', () => {
  it.each([
    ['Autohaus Gruber GmbH', 'autohaus-gruber-gmbh'],
    ['Autohaus Müller', 'autohaus-mueller'],
    ['Größe Äpfel Öl', 'groesse-aepfel-oel'],
    ['  Auto & Co. -- Süd!  ', 'auto-co-sued'],
    ['Café', 'cafe'],
    ['***', ''],
  ])('%s -> %s', (name, slug) => {
    expect(slugifyTenantName(name)).toBe(slug)
  })
})

describe('isValidTenantSlug', () => {
  it.each([
    ['autohaus-gruber-2', true],
    ['autohaus gruber', false],
    ['Autohaus', false],
    ['müller', false],
    ['a--b', false],
    ['-a', false],
    ['', false],
  ])('%j -> %s', (slug, valid) => {
    expect(isValidTenantSlug(slug)).toBe(valid)
  })
})
