import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1546: empty "Entwurf anlegen" marks all required fields at once (synthetic data). */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

for (const width of [375, 1280]) {
  test.describe(`Purchase bill required fields (AUT-1546, ${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
        route.fulfill(json(createMockListResponse([]))),
      )
    })

    test(`WHEN empty form is submitted THEN all errors show at the fields and focus is on the vendor (${width})`, async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      let createCalls = 0
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) => {
        if (route.request().method() === 'POST') createCalls += 1
        return route.fulfill(json({}))
      })
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new')
      const f = DE_FINANCE.purchaseBills.form
      const vendor = page.getByRole('combobox').first()
      const number = page.getByLabel(f.vendorBillNumber)
      await expect(vendor).not.toHaveAttribute('aria-invalid', 'true')

      await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click()

      await expect(vendor).toHaveAttribute('aria-invalid', 'true')
      await expect(number).toHaveAttribute('aria-invalid', 'true')
      await expect(page.getByText(f.vendorRequired)).toBeVisible()
      await expect(page.getByText(f.vendorInvoiceNumberRequired)).toBeVisible()
      await expect(page.getByText(f.atLeastOneLine)).toBeVisible()
      await expect(vendor).toBeFocused()
      expect(createCalls).toBe(0)
      if (width < 600) await expectNoPageScroll(page)
      expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
      await testInfo.attach(`bill-new-required-errors-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test(`WHEN the number is typed THEN its error clears (${width})`, async ({ page }, testInfo) => {
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new')
      const f = DE_FINANCE.purchaseBills.form
      await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click()
      await expect(page.getByText(f.vendorInvoiceNumberRequired)).toBeVisible()
      await page.getByLabel(f.vendorBillNumber).fill('INV-1546')
      await expect(page.getByText(f.vendorInvoiceNumberRequired)).toHaveCount(0)
      await expect(page.getByText(f.vendorRequired)).toBeVisible()
      await testInfo.attach(`bill-new-required-number-cleared-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  })
}
