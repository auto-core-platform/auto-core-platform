import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockVendor } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-1836: a vendor with linked records cannot be deleted; the list says why and the API error names the counts. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockVendors(page: Page, deleteStatus: number) {
  const vendors = [
    { ...createMockVendor({ id: 'v-linked', name: 'Hella Parts Direct' }), linked_records_count: 1 },
    { ...createMockVendor({ id: 'v-free', name: 'Freie Teile GmbH' }), linked_records_count: 0 },
  ]
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/capped-count'), (route) =>
    route.fulfill(json({ count: 2, capped: false })),
  )
  // Offen/Überfällig list columns (AUT-1841).
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill(json(createMockListResponse(vendors))),
  )
  await page.route(/\/api\/vendors\/v-free$/, (route) =>
    route.fulfill(
      deleteStatus === 400
        ? json(
            {
              statusCode: 400,
              code: 'VENDOR_HAS_LINKED_RECORDS',
              message: 'Vendor cannot be deleted because linked records exist.',
              purchaseOrders: '1',
              purchaseInvoices: '2',
              vehiclePurchases: '0',
              vendorArticles: '0',
            },
            400,
          )
        : json({ id: 'v-free' }),
    ),
  )
}

async function openRowMenu(page: Page, name: string) {
  const row = page.getByRole('row').filter({ hasText: name })
  if (await row.count()) {
    await row.getByRole('cell').last().click({ button: 'right' })
    return
  }
  await page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: /Zeilenaktionen/ }).click()
}

const deleteItem = (page: Page) => page.getByRole('button', { name: 'Löschen' }).or(page.getByRole('menuitem', { name: 'Löschen' }))

for (const width of [375, 1280] as const) {
  test.describe(`AUT-1836 vendor delete (${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
    })

    test(`WHEN a vendor has linked records THEN Löschen is not offered and no confirm opens (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockVendors(page, 200)
      await new AutoCorePage(page, 'Lieferanten').navigate('/vendors')
      const hella = page.getByRole('row').filter({ hasText: 'Hella Parts Direct' }).or(
        page.getByRole('listitem').filter({ hasText: 'Hella Parts Direct' }),
      )
      await expect(hella.first()).toBeVisible()
      await hella.first().click({ button: 'right', position: { x: 20, y: 10 } })
      await expect(hella.first().getByRole('button', { name: /Zeilenaktionen/ })).toHaveCount(0)
      await expect(deleteItem(page)).toHaveCount(0)
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await testInfo.attach(`vendor-delete-blocked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN the API rejects the delete THEN the toast names reason and counts (${width})`, async ({ page }, testInfo) => {
      await mockVendors(page, 400)
      await new AutoCorePage(page, 'Lieferanten').navigate('/vendors')
      await openRowMenu(page, 'Freie Teile GmbH')
      await deleteItem(page).first().click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen' }).click()
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Löschen nicht möglich' })
      await expect(toast).toContainText('1 Bestellung, 2 Eingangsrechnungen')
      await expect(toast).toContainText('Erst Verknüpfungen lösen')
      await expect(toast).not.toContainText('Fahrzeugank')
      await expect(toast).not.toContainText('Artikelzuordnung')
      await expect(toast.getByRole('button', { name: 'Stattdessen deaktivieren' })).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      await testInfo.attach(`vendor-delete-linked-toast-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
