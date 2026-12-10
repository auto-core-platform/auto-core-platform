import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'

/**
 * AUT-1919: an advisor can quote a scheduled order before the appointment, and a closed order names the reason
 * instead of the generic read-only text. The API is mocked like the estimate smoke spec; the backend rule is
 * covered by the status-list tests in apps/core-api and apps/core-web.
 */

const ORDER_ID = 'order-est-scheduled'

async function openOrder(page: import('@playwright/test').Page, status: 'SCHEDULED' | 'COMPLETED') {
  const corePage = new AutoCorePage(page, 'Order')
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0001', status })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
  })
  await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
}

test.describe('Workshop order: Kostenvoranschlag by order status', () => {
  test('scheduled order offers the estimate creation button', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await openOrder(page, 'SCHEDULED')

    const button = page.getByRole('button', { name: 'Kostenvoranschlag erstellen' })
    await expect(button).toBeVisible()
    await expect(page.getByTestId('estimate-empty-state')).toContainText('Noch kein Kostenvoranschlag')
    await button.scrollIntoViewIfNeeded()
    await testInfo.attach('estimate-scheduled-create-offered-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('completed order explains why no estimate can be created', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await openOrder(page, 'COMPLETED')

    const empty = page.getByTestId('estimate-empty-state')
    await expect(empty).toHaveText('Auftrag abgeschlossen – kein neuer KVA möglich')
    await expect(page.getByRole('button', { name: 'Kostenvoranschlag erstellen' })).toHaveCount(0)
    await empty.scrollIntoViewIfNeeded()
    await testInfo.attach('estimate-completed-reason-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
