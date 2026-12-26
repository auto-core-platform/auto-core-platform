import { describe, expect, it } from 'vitest'

import { buildHomeSiteFilter, type AttendanceHomeSites } from './home-site'

const two: AttendanceHomeSites = {
  sites: [{ id: 'main', name: 'Wien' }, { id: 'grz', name: 'Graz' }],
  employees: [
    { employeeId: 'anna', siteId: 'main', siteName: 'Wien' },
    { employeeId: 'bernd', siteId: 'grz', siteName: 'Graz' },
    { employeeId: 'clara', siteId: null, siteName: null },
  ],
}
const shown = (param: string | null, active: string | null, data = two) => {
  const filter = buildHomeSiteFilter(data, param, active)
  return ['anna', 'bernd', 'clara'].filter(filter.includes)
}

describe('buildHomeSiteFilter (AUT-3027)', () => {
  it('preselects the active site and keeps people without a home site', () => {
    expect(buildHomeSiteFilter(two, null, 'grz').value).toBe('grz')
    expect(shown(null, 'grz')).toEqual(['bernd', 'clara'])
  })

  it('lets the URL win, including all', () => {
    expect(shown('main', 'grz')).toEqual(['anna', 'clara'])
    expect(shown('all', 'grz')).toEqual(['anna', 'bernd', 'clara'])
  })

  it('falls back for an unknown URL value and without an active site', () => {
    expect(buildHomeSiteFilter(two, 'gone', 'grz').value).toBe('grz')
    expect(buildHomeSiteFilter(two, null, null).value).toBe('all')
  })

  it('never filters a company with one site, nor before the data is there', () => {
    const one = { ...two, sites: [two.sites[0]] }
    expect(buildHomeSiteFilter(one, 'grz', 'main')).toMatchObject({ multiSite: false, value: 'all' })
    expect(shown('grz', 'main', one)).toEqual(['anna', 'bernd', 'clara'])
    expect(buildHomeSiteFilter(undefined, 'grz', 'main').value).toBe('all')
  })
})
