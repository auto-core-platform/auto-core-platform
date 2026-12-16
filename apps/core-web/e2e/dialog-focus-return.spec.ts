import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import customersDe from '../../../locales/de/customers.json' with { type: 'json' }
import salesDe from '../../../locales/de/sales.json' with { type: 'json' }
import { createMockListResponse } from './utils/mock-factories'

/**
 * AUT-2614: dialogs opened by state (no Radix trigger) returned focus to <body> on Escape.
 * The shared primitives now hand focus back to the element that was focused when they opened.
 */

async function mockEmptyList(page: Page, path: string) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([])),
    })
  })
}

const ACTIVE_IS_BODY = () => document.activeElement === document.body

for (const width of [1280, 375]) {
  test.describe(`Focus returns to the opener at ${width}px (AUT-2614)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test(`Escape on "+ Kunde" returns focus to the button (de, ${width})`, async ({ page }, testInfo) => {
      await mockEmptyList(page, '/api/customers')
      const corePage = new AutoCorePage(page, customersDe.list.addCustomer)
      await corePage.navigate('/customers')
      const opener = corePage.createButton
      await opener.focus()
      await opener.click()
      await expect(page.getByRole('dialog')).toBeVisible()

      await page.keyboard.press('Escape')

      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(opener).toBeFocused()
      expect(await page.evaluate(ACTIVE_IS_BODY)).toBe(false)
      await testInfo.attach(`aut-2614-customer-focus-return-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`Escape on "+ Rechnung" returns focus to the button (de, ${width})`, async ({ page }, testInfo) => {
      await mockEmptyList(page, '/api/invoices')
      const corePage = new AutoCorePage(page, salesDe.invoices.list.newInvoice)
      await corePage.navigate('/sales/invoices')
      const opener = corePage.createButton
      await opener.focus()
      await opener.click()
      await expect(page.getByRole('dialog')).toBeVisible()

      await page.keyboard.press('Escape')

      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(opener).toBeFocused()
      await testInfo.attach(`aut-2614-invoice-focus-return-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`Strg+K closed with Escape returns focus to the previous element (de, ${width})`, async ({ page }, testInfo) => {
      await mockEmptyList(page, '/api/customers')
      const corePage = new AutoCorePage(page, customersDe.list.addCustomer)
      await corePage.navigate('/customers')
      const previous = corePage.createButton
      await previous.focus()
      await page.keyboard.press('ControlOrMeta+k')
      await expect(page.getByRole('dialog')).toBeVisible()

      await page.keyboard.press('Escape')

      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(previous).toBeFocused()
      await testInfo.attach(`aut-2614-palette-focus-return-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
