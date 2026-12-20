import { describe, expect, it } from 'vitest'
import { resolveInvoiceSiteState } from './use-invoice-site'

const sites = [
  { id: 'wien', name: 'Wien' },
  { id: 'graz', name: 'Graz' },
]

describe('resolveInvoiceSiteState (AUT-2848)', () => {
  it('flags an invoice of another allowed site and offers the switch', () => {
    const state = resolveInvoiceSiteState({ site_id: 'graz', site: { name: 'Graz' } }, 'wien', sites)
    expect(state).toMatchObject({ isOtherSite: true, siteName: 'Graz', canSwitch: true, multiSite: true })
  })

  it('does not flag an invoice of the active site', () => {
    expect(resolveInvoiceSiteState({ site_id: 'wien', site: { name: 'Wien' } }, 'wien', sites).isOtherSite).toBe(false)
  })

  it('cannot switch to a site the member has no access to', () => {
    const state = resolveInvoiceSiteState({ site_id: 'linz', site: { name: 'Linz' } }, 'wien', sites)
    expect(state).toMatchObject({ isOtherSite: true, canSwitch: false, siteName: 'Linz' })
  })

  it('is neutral while the invoice or the active site is unknown', () => {
    expect(resolveInvoiceSiteState(undefined, 'wien', sites).isOtherSite).toBe(false)
    expect(resolveInvoiceSiteState({ site_id: 'graz' }, null, sites).isOtherSite).toBe(false)
  })
})
