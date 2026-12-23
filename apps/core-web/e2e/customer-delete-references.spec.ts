import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import { DE_CUSTOMERS } from './helpers/de-customers'
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import enErrors from '../../../locales/en/errors.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }

/**
 * AUT-2671: deleting a customer with linked records names a way that exists (block or GDPR erasure), never archive.
 * The DELETE answer is mocked with the API's stable code; the toast text comes from the locale catalogue.
 */
const customer = createMockCustomer({ id: 'cust-refs', first_name: 'Anna', last_name: 'Alpin', email: 'anna@berge.at' })
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const
const LANGUAGES = [
  {
    code: 'de',
    text: deErrors.codes.CUSTOMER_HAS_ACTIVE_REFERENCES,
    more: DE_COMMON.peek.moreActions,
    del: DE_CUSTOMERS.list.delete,
  },
  { code: 'en', text: enErrors.codes.CUSTOMER_HAS_ACTIVE_REFERENCES, more: enCommon.peek.moreActions, del: enCustomers.list.delete },
] as const

async function mockCustomer(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([customer])) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => {
    if (route.request().method() === 'DELETE') {
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'CUSTOMER_HAS_ACTIVE_REFERENCES',
          message: 'Customer cannot be deleted because it has linked orders, invoices or tyre sets.',
        }),
      })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(customer) })
  })
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    test(`WHEN a customer with references is deleted THEN the ${language.code} toast names block or GDPR erasure at ${viewport.name}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      if (language.code === 'en') {
        await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
      }
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await mockCustomer(page)
      await page.goto(`/customers?peek=${customer.id}`)

      const sheet = page.getByTestId('entity-peek-sheet')
      await expect(sheet).toBeVisible()
      if (viewport.width === 375) {
        await sheet.getByRole('button', { name: language.more }).click()
        await page.getByTestId('entity-peek-more-actions').getByRole('button', { name: language.del }).click()
      } else {
        await sheet.getByRole('button', { name: language.more }).click()
        await page.getByRole('menuitem', { name: language.del }).click()
      }
      await page.getByRole('alertdialog').getByRole('button', { name: language.del, exact: true }).click()

      const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: language.text })
      await expect(toast).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      await expect(toast).not.toContainText(/archiv|deaktiv|deactivate/i)
      await expect(toast).toContainText(/Reifensätze|tyre sets/)
      await testInfo.attach(`customer-delete-references-${language.code}-${viewport.name}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
      await testInfo.attach(`customer-delete-references-${language.code}-${viewport.name}-toast`, {
        body: await toast.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    })
  }
}
