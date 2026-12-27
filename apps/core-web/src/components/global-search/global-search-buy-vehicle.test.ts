// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { filterQuickActionSections } from './global-search-quick-actions'
import { getGlobalSearchQuickActionSections } from './global-search-quick-actions-data'

const hrefs = (query: string, role: Parameters<typeof accessForRole>[0] = 'SALES') =>
  filterQuickActionSections(getGlobalSearchQuickActionSections(null, accessForRole(role)), query).flatMap((section) =>
    section.items.map((item) => item.href))

describe('Cmd+K "Fahrzeug ankaufen" (AUT-3591)', () => {
  it.each(['Fahrzeug ankaufen', 'Ankauf', 'Inzahlungnahme'])('finds the purchase form for "%s"', (query) => {
    expect(hrefs(query)).toContain(APP_ROUTE_PATHS.vehicleStockPurchaseNew)
  })

  it('offers it only with access to the vehicle stock', () => {
    expect(hrefs('Inzahlungnahme', 'TECH')).not.toContain(APP_ROUTE_PATHS.vehicleStockPurchaseNew)
  })
})
