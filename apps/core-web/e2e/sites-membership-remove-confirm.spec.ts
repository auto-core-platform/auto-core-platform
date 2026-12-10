import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'

/** AUT-1645: removing a site assignment asks first and names the person. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const site = {
  id: 'site-1',
  tenant_id: 'tenant-1',
  legal_entity_id: 'le-1',
  code: 'WIE',
  name: 'Wien',
  address_street: null,
  address_city: null,
  address_zip: null,
  timezone: 'Europe/Vienna',
  holiday_country_iso: 'AT',
  holiday_subdivision_code: null,
  is_active: true,
  legal_entity: { id: 'le-1', name: 'Example GmbH', country_iso: 'AT' },
  _count: { memberships: 1, bays: 0, storageLocations: 0 },
}
const membership = {
  id: 'ms-1',
  user_id: 'user-1',
  user: { email: 'testauto@auto.core.at', firstName: 'Selma', lastName: 'Test' },
  tenantMember: { role: 'ADMIN' },
}

async function openSites(page: Page, deleteStatus = 204) {
  const deletes: string[] = []
  await page.setViewportSize({ width: 375, height: 812 })
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/sites\/[^/]+\/memberships(\/.*)?$/), (route) => {
    if (route.request().method() === 'DELETE') {
      deletes.push(route.request().url())
      return route.fulfill(
        deleteStatus === 204 ? { status: 204 } : json({ statusCode: deleteStatus, message: 'Removal failed' }, deleteStatus),
      )
    }
    return route.fulfill(json([membership]))
  })
  await new AutoCorePage(page, '').navigate('/settings/sites')
  return deletes
}

test.describe('Site membership removal confirmation (AUT-1645)', () => {
  test('Entfernen asks with the name; cancel sends nothing, confirm removes', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const deletes = await openSites(page)

    await page.getByRole('button', { name: 'Entfernen' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Selma Test (testauto@auto.core.at) entfernen?')
    await expect(dialog).toContainText('Verliert den Zugriff auf Wien')
    await testInfo.attach('site-membership-remove-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(dialog).toHaveCount(0)
    expect(deletes).toEqual([])

    await page.getByRole('button', { name: 'Entfernen' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Entfernen' }).click()
    await expect.poll(() => deletes.length).toBe(1)
    expect(deletes[0]).toContain('/api/sites/site-1/memberships/user-1')
    expect(errors).toEqual([])
  })

  test('a failing removal shows the error toast', async ({ page }, testInfo) => {
    const deletes = await openSites(page, 500)
    await page.getByRole('button', { name: 'Entfernen' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Entfernen' }).click()
    await expect.poll(() => deletes.length).toBe(1)
    await expect(page.locator('[data-sonner-toast]')).toBeVisible()
    await testInfo.attach('site-membership-remove-failed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
