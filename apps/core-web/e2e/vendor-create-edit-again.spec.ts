import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-2701: after any refused create the failed row offers "Bearbeiten"; the dialog returns with every entry. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const TAKEN_BODY = {
  code: 'VENDOR_ACCOUNT_NUMBER_TAKEN',
  message: 'Another vendor already uses this account number.',
  existingVendorId: 'vendor-existing',
  existingVendorName: 'Vorhandener Lieferant',
}

async function openRefusedCreate(page: Page, refusal: { status: number; body: unknown }, posts: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/capped-count'), (route) => route.fulfill(json({ count: 0, isCapped: false })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/duplicates'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON())
      return route.fulfill(json(refusal.body, refusal.status))
    }
    return route.fulfill(json(createMockListResponse([])))
  })
  const corePage = new AutoCorePage(page, deFinance.vendors.list.create)
  await corePage.navigate('/vendors')
  await corePage.createButton.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(deFinance.columns.name).fill('Nordteile')
  await dialog.getByLabel(deFinance.columns.email).fill('nord@example.test')
  await dialog.getByLabel(deFinance.vendors.dialog.accountNumber).fill('K-88')
  await dialog.getByRole('button', { name: deFinance.vendors.dialog.saveVendor }).click()
}

for (const width of [375, 1280]) {
  test.describe(`Vendor create: Bearbeiten after a refusal (AUT-2701) at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN the server refuses with a server error THEN Bearbeiten brings back the dialog with all entries and nothing is created again', async ({ page }, testInfo) => {
      const posts: unknown[] = []
      await openRefusedCreate(page, { status: 500, body: {} }, posts)

      await page.getByRole('button', { name: deCommon.dataTable.loading.edit }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByLabel(deFinance.columns.name)).toHaveValue('Nordteile')
      await expect(dialog).toContainText(deFinance.vendors.dialog.title)
      await expect(dialog.getByLabel(deFinance.columns.name)).toBeFocused()
      await expect(dialog.getByLabel(deFinance.columns.email)).toHaveValue('nord@example.test')
      await expect(dialog.getByLabel(deFinance.vendors.dialog.accountNumber)).toHaveValue('K-88')
      await expect(dialog.getByTestId('vendor-create-refused')).toBeVisible()
      await testInfo.attach(`vendor-create-edit-again-server-error-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(posts).toHaveLength(1)
    })

    test('WHEN the account number is taken THEN the refusal stands at the account number field in the reopened dialog', async ({ page }, testInfo) => {
      const posts: unknown[] = []
      await openRefusedCreate(page, { status: 409, body: TAKEN_BODY }, posts)

      await page.getByRole('button', { name: deCommon.dataTable.loading.edit }).click()
      const dialog = page.getByRole('dialog')
      const field = dialog.getByLabel(deFinance.vendors.dialog.accountNumber)
      await expect(field).toHaveValue('K-88')
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      // The refused field gets the focus, so it is on screen in the longer dialog (AUT-3710).
      await expect(field).toBeFocused()
      await expect(dialog.locator('#accountNumber-error')).toBeVisible()
      await testInfo.attach(`vendor-create-edit-again-account-number-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(posts).toHaveLength(1)
    })
  })
}
