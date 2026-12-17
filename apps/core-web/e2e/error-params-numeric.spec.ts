import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockListResponse } from './utils/mock-factories'

const TEXT = {
  de: { tab: 'Arbeitsplätze', create: '+ Arbeitsplatz', dialog: 'Arbeitsplatz anlegen', name: 'Name', submit: 'Anlegen' },
  en: { tab: 'Bays', create: '+ Bay', dialog: 'Create Bay', name: 'Name', submit: 'Create' },
} as const

const CASES = [
  {
    key: 'stock-quantity-max',
    code: { code: 'STOCK_QUANTITY_TOO_LARGE', params: { max: 99999 } },
    expected: { de: 'Die Menge ist zu groß (max. 99999 pro Buchung).', en: 'Quantity too large (max. 99999 per booking).' },
  },
  {
    key: 'sort-order-range',
    code: { code: 'VALUE_OUT_OF_RANGE', min: 0, max: 9999 },
    expected: { de: 'Wert außerhalb des Bereichs (0 bis 9999).', en: 'Value out of range (0 to 9999).' },
  },
  {
    key: 'bay-name-too-long',
    code: { code: 'MASTER_DATA_FIELD_TOO_LONG', max: 60, field_issues: [{ field: 'name', code: 'MASTER_DATA_FIELD_TOO_LONG' }] },
    expected: { de: 'Der Wert ist zu lang (max. 60 Zeichen).', en: 'The value is too long (max. 60 characters).' },
  },
] as const

/** Bay list loads; every create answers 400 with the given coded body (numbers as the API sends them). */
async function mockBayCreateFailure(page: Page, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), async (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 400, message: 'Validation failed', ...(body as object) }),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([createMockBay({ id: 'bay-1', name: 'Bühne 1', kind: 'LIFT', sortOrder: 0 })])),
    })
  })
}

for (const locale of ['de', 'en'] as const) {
  for (const width of [1280, 375]) {
    test.describe(`AUT-2584 numeric error params ${locale} at ${width}px`, () => {
      test.use({ viewport: { width, height: 812 } })

      for (const scenario of CASES) {
        test(`WHEN the API answers ${scenario.code.code} with its limit THEN the toast shows the number and no {{…}} (${locale})`, async ({ page }, testInfo) => {
          const text = TEXT[locale]
          await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), locale)
          await mockBayCreateFailure(page, scenario.code)
          await new AutoCorePage(page, text.tab).navigate('/settings/bays')
          await page.getByRole('button', { name: text.create }).click()
          const dialog = page.getByRole('dialog', { name: text.dialog })
          await dialog.getByLabel(text.name).fill('Bühne 2')
          await dialog.getByRole('button', { name: text.submit }).click()

          const toast = page.locator('[data-sonner-toast][data-type="error"]')
          await expect(toast).toBeVisible()
          await expect(toast).toHaveCSS('opacity', '1')
          await expect(toast).toContainText(scenario.expected[locale])
          expect(await toast.innerText()).not.toContain('{{')
          await testInfo.attach(`error-params-${scenario.key}-${locale}-${width}`, {
            body: await page.screenshot(),
            contentType: 'image/png',
          })
        })
      }
    })
  }
}
