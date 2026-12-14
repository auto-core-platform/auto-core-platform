import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './mock-factories'

export async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

/** Mocks everything the workshop order detail page loads, so it renders fully without a backend. */
export async function mockWorkshopOrderPage(page: Page, id: string, orderNumber: string) {
  const order = {
    ...createMockWorkshopOrder({
      id,
      order_number: orderNumber,
      status: 'COMPLETED',
      customer: createMockCustomer({ id: 'cust-orderer', first_name: 'Max', last_name: 'Muster' }),
    }),
    customer_id: 'cust-orderer',
  }
  await mockJson(page, `/api/workshop/orders/${id}`, order)
  await mockJson(page, `/api/workshop/orders/${id}/estimates`, { data: [] })
  await mockJson(page, `/api/workshop/orders/${id}/communications`, { data: [] })
  await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: [] })
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/inventory', { data: [] })
  await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
}
