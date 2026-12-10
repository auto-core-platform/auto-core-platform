import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { createMockListResponse } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/** AUT-1833: a vendor with the same name or email is hinted before saving; a taken account number names and links the vendor. */

const dialog = deFinance.vendors.dialog
const EXISTING = { id: 'vendor-existing', name: 'Bosch Parts Direct', accountNumber: 'VEND-BOS' }
const TAKEN_BODY = {
  code: 'VENDOR_ACCOUNT_NUMBER_TAKEN',
  message: 'Another vendor already uses this account number.',
  existingVendorId: EXISTING.id,
  existingVendorName: EXISTING.name,
}

async function mockBase(page: Page, duplicates: unknown[], onPost: (route: Parameters<Parameters<Page['route']>[1]>[0]) => Promise<void>) {
  const json = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.fallback(),
    )
  await json('/api/me/sites', [])
  await json('/api/saved-views', [])
  await json('/api/vendors/capped-count', { count: 0, isCapped: false })
  await json('/api/vendors/payables', [])
  await json('/api/brands', createMockListResponse([]))
  await json('/api/vendors', createMockListResponse([]))
  await json('/api/vendors/duplicates', duplicates)
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.request().method() === 'POST' ? onPost(route) : route.fallback(),
  )
}

async function fillDialog(page: Page) {
  const corePage = new AutoCorePage(page, deFinance.vendors.list.create)
  await corePage.navigate('/vendors')
  await corePage.createButton.first().click()
  await page.getByLabel(deFinance.columns.name, { exact: true }).fill('Bosch Parts Direct')
  await page.getByLabel(deFinance.columns.email, { exact: true }).fill('sales@bosch-parts.com')
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Vendor duplicates at ${viewport.width}px (AUT-1833)`, () => {
    test.use({ viewport })

    test('WHEN name and email match an existing vendor THEN the dialog hints with a link and saving stays possible', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts = { n: 0 }
      await mockBase(page, [{ ...EXISTING, matchedOn: ['name', 'email'] }], async (route) => {
        posts.n += 1
        await route.fulfill({ status: 201, json: { id: 'vendor-new' } })
      })
      await fillDialog(page)

      const hint = page.getByTestId('vendor-duplicate-hint')
      await expect(hint).toContainText('Bosch Parts Direct')
      await expect(hint).toContainText(dialog.duplicateMatchName)
      const link = hint.getByRole('link', { name: dialog.openExisting })
      await expect(link).toHaveAttribute('href', `/vendors/${EXISTING.id}`)
      if (viewport.width < 640) expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      await testInfo.attach(`vendor-duplicate-hint-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByLabel(dialog.accountNumber, { exact: true }).fill('VEND-NEW')
      await page.getByRole('button', { name: dialog.saveVendor }).click()
      await expect.poll(() => posts.n).toBe(1)
      expect(errors).toEqual([])
    })

    test('WHEN no vendor matches THEN no hint is shown', async ({ page }, testInfo) => {
      await mockBase(page, [], (route) => route.fulfill({ status: 201, json: { id: 'vendor-new' } }))
      await fillDialog(page)

      await expect(page.getByLabel(dialog.accountNumber, { exact: true })).toBeVisible()
      await expect(page.getByTestId('vendor-duplicate-hint')).toHaveCount(0)
      await testInfo.attach(`vendor-no-duplicate-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the account number is taken THEN the row names the vendor and links it', async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 409, urlSuffix: '/api/vendors' })
      await mockBase(page, [], (route) => route.fulfill({ status: 409, json: TAKEN_BODY }))
      await fillDialog(page)
      await page.getByLabel(dialog.accountNumber, { exact: true }).fill('VEND-BOS')
      await page.getByRole('button', { name: dialog.saveVendor }).click()

      const alert = page.getByRole('alert')
      await expect(alert).toContainText(`Diese Kontonummer gehört zu ${EXISTING.name}.`)
      const link = alert.getByRole('link', { name: dialog.openExisting })
      await expect(link).toHaveAttribute('href', `/vendors/${EXISTING.id}`)
      if (viewport.width < 640) expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      await testInfo.attach(`vendor-account-number-taken-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
