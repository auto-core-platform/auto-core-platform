import { describe, expect, it } from 'vitest'

import { createSiteId, filterByHomeSite } from './employee-home-site'

describe('employee home site', () => {
  it('filters nothing without a chosen site', () => {
    const rows = [{ homeSiteId: 'a' }, { homeSiteId: 'b' }]
    expect(filterByHomeSite(rows, undefined)).toBe(rows)
  })

  it('takes the chosen site over the active one, and no active site it cannot offer', () => {
    const sites = [{ id: 'a' }, { id: 'b' }]
    expect(createSiteId('b', 'a', sites)).toBe('b')
    expect(createSiteId('', 'a', sites)).toBe('a')
    expect(createSiteId('', 'foreign', sites)).toBe('')
    expect(createSiteId('', null, sites)).toBe('')
  })
})
