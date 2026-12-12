import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'

/** AUT-1663: all members assigned explains itself and offers an invite; names stay readable at 768px. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const site = {
  id: 'site-1',
  tenant_id: 'tenant-1',
  legal_entity_id: 'le-1',
  code: 'GRZ',
  name: 'Autohaus Graz Zentrum Süd',
  address_street: null,
  address_city: null,
  address_zip: null,
  timezone: 'Europe/Vienna',
  holiday_country_iso: 'AT',
  holiday_subdivision_code: null,
  is_active: true,
  legal_entity: { id: 'le-1', name: 'Beispiel Fahrzeughandel und Service GmbH', country_iso: 'AT' },
  _count: { memberships: 1, bays: 0, storageLocations: 0 },
}
const membership = {
  id: 'ms-1',
  user_id: 'user-1',
  user: { email: 'selma.test@example.com', firstName: 'Selma', lastName: 'Test' },
  tenantMember: { role: 'ADMIN' },
}
const tenantMember = { userId: 'user-1', email: 'selma.test@example.com', firstName: 'Selma', lastName: 'Test', role: 'ADMIN', isActive: true }

async function openSites(page: Page, width: number, tenantMembers: unknown[]) {
  await page.setViewportSize({ width, height: 1024 })
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: tenantMembers, meta: { total: tenantMembers.length, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/sites\/[^/]+\/memberships(\/.*)?$/), (route) =>
    route.fulfill(json([membership])),
  )
  await new AutoCorePage(page, '').navigate('/settings/sites')
}

test.describe('Site assignment: all members assigned (AUT-1663)', () => {
  test('explains why the picker is empty and links to the invite', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openSites(page, 1440, [tenantMember])
    const hint = page.getByTestId('site-members-all-assigned')
    await expect(hint).toContainText('Alle Teammitglieder sind diesem Standort bereits zugeordnet')
    await expect(hint.getByRole('link', { name: '+ Mitglied einladen' })).toHaveAttribute('href', '/settings/team')
    await expect(page.locator('#site-member-add')).toBeDisabled()
    await testInfo.attach('site-members-all-assigned-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('no hint while members are still available', async ({ page }) => {
    await openSites(page, 1440, [tenantMember, { ...tenantMember, userId: 'user-2', email: 'max@example.com' }])
    await expect(page.locator('#site-member-add')).toBeEnabled()
    await expect(page.getByTestId('site-members-all-assigned')).toHaveCount(0)
  })

  test('site name and legal entity wrap fully at 768px', async ({ page }, testInfo) => {
    await openSites(page, 768, [tenantMember])
    const name = page.getByRole('cell', { name: 'Autohaus Graz Zentrum Süd' })
    const entity = page.getByRole('cell', { name: 'Beispiel Fahrzeughandel und Service GmbH' })
    for (const cell of [name, entity]) {
      await expect(cell).toBeVisible()
      const overflow = await cell.evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)
    }
    await testInfo.attach('sites-table-names-wrap-de-768', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
