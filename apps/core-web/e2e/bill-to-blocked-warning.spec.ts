import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1171: a blocked bill-to customer is flagged on the order (synthetic data only). */
const ORDER_ID = 'wo-bill-to-blocked'
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const
const PAYER = {
  id: 'cust-payer-blocked',
  type: 'COMPANY',
  company_name: 'Leasing Beispiel GmbH',
  first_name: 'Lea',
  last_name: 'Sing',
  block_level: 'INVOICING',
  block_reason: 'Offener Saldo',
}

async function attach(page: Page, testInfo: TestInfo, name: string, proof: Locator) {
  await proof.scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openOrder(page: Page, payer: Record<string, unknown>) {
  const order = {
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-1171',
      status: 'COMPLETED',
      customer: createMockCustomer({ id: 'cust-orderer', first_name: 'Max', last_name: 'Muster' }),
    }),
    customer_id: 'cust-orderer',
    bill_to_customer_id: payer.id,
    bill_to_customer: payer,
  }
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, order)
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/estimates`, { data: [] })
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/communications`, { data: [] })
  await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: [] })
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
}

test.describe('Blocked bill-to customer on the workshop order (AUT-1171)', () => {
  for (const viewport of VIEWPORTS) {
    test(`${viewport.width}px: the order warns about a blocked bill-to (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await openOrder(page, PAYER)

      const warning = page.getByTestId('order-bill-to-blocked')
      await expect(warning).toContainText(deWorkshop.orderParties.billToBlocked)
      await expect(warning).toContainText('Offener Saldo')
      if (viewport.width < 600) await expectNoPageScroll(page)
      await attach(page, testInfo, `order-bill-to-blocked-de-${viewport.width}`, warning)
    })

    test(`${viewport.width}px: the order warns about a blocked bill-to (EN)`, async ({ page }, testInfo) => {
      await page.addInitScript(
        ([key, value]) => window.localStorage.setItem(key, value),
        [UI_LANGUAGE_STORAGE_KEY, 'en'] as const,
      )
      await page.setViewportSize(viewport)
      await openOrder(page, PAYER)

      const warning = page.getByTestId('order-bill-to-blocked')
      await expect(warning).toContainText(enWorkshop.orderParties.billToBlocked)
      await attach(page, testInfo, `order-bill-to-blocked-en-${viewport.width}`, warning)
    })
  }

  test('1280px: no warning when the bill-to customer is not blocked', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openOrder(page, { ...PAYER, block_level: 'NONE', block_reason: null })

    await expect(page.getByTestId('order-bill-to-value')).toHaveText('Leasing Beispiel GmbH')
    await expect(page.getByTestId('order-bill-to-blocked')).toHaveCount(0)
    await attach(page, testInfo, 'order-bill-to-not-blocked-de-1280', page.getByTestId('order-bill-to'))
  })
})
