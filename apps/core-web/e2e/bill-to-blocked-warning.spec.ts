import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1171: a blocked bill-to customer is flagged on the order (synthetic data only). */
const ORDER_ID = 'wo-bill-to-blocked'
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
  for (const viewport of [{ width: 375, height: 812 }] as const) {
    test(`${viewport.width}px: the order warns about a blocked bill-to (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await openOrder(page, PAYER)

      const warning = page.getByTestId('order-bill-to-blocked')
      await expect(warning).toContainText(deWorkshop.orderParties.billToBlocked)
      await expect(warning).toContainText('Offener Saldo')
      if (viewport.width < 600) await expectNoPageScroll(page)
      await attach(page, testInfo, `order-bill-to-blocked-de-${viewport.width}`, warning)
    })
  }
})
