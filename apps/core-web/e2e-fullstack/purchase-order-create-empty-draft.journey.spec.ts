import { test, expect, type APIRequestContext } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'
import financeDe from '../../../locales/de/finance.json' with { type: 'json' }

// Pre-existing app-shell React warning, not part of this flow (same as vendor-create-without-brand).
const KNOWN_SHELL_WARNING = 'Encountered a script tag while rendering React component'
const API = `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api`

async function createVendor(request: APIRequestContext, name: string) {
  const response = await request.post(`${API}/vendors`, {
    headers: { Authorization: `Bearer ${loadE2eFullstackFixture().authToken}` },
    data: { name, email: 'entwurf@example.com', accountNumber: `ED-${Date.now()}` },
  })
  expect(response.ok(), `POST /vendors failed: ${response.status()} ${await response.text()}`).toBeTruthy()
}

test.describe('Full-stack empty purchase-order draft (AUT-3282)', () => {
  test('WHEN a vendor is picked and "Bestellung anlegen" is pressed THEN the real backend creates the draft and the detail opens with focus in the part search; the empty draft cannot be sent', async ({
    page,
    request,
  }, testInfo) => {
    const consoleErrors: string[] = []
    const failedResponses: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().startsWith(KNOWN_SHELL_WARNING) && !msg.text().startsWith('Failed to load resource')) {
        consoleErrors.push(msg.text())
      }
    })
    page.on('response', (res) => {
      if (res.url().includes('/api/') && res.status() >= 400) {
        failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
      }
    })

    const name = `Entwurf Teile ${Date.now()}`
    await createVendor(request, name)

    await gotoWithReadySession(page, '/purchase-orders/new')
    await page.getByPlaceholder(financeDe.purchaseOrders.create.searchPlaceholder).fill(name)
    await page.getByRole('option', { name: new RegExp(name) }).click()

    const created = page.waitForResponse(
      (res) => res.url().endsWith('/api/purchase-orders') && res.request().method() === 'POST',
    )
    await page.getByRole('button', { name: financeDe.purchaseOrders.create.createButton }).click()
    const response = await created
    expect(response.status()).toBe(201)
    const order = (await response.json()) as { id: string; items: unknown[] }
    expect(order.items).toEqual([])

    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${order.id}`))
    await expect(page.getByPlaceholder(financeDe.purchaseOrders.detail.searchPartsPlaceholder)).toBeFocused()
    await testInfo.attach('po-empty-draft-detail-quick-add-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Anti-criterion: an order without a line cannot be marked as sent.
    const markSent = await request.post(`${API}/purchase-orders/${order.id}/mark-as-sent`, {
      headers: { Authorization: `Bearer ${loadE2eFullstackFixture().authToken}` },
    })
    expect(markSent.status()).toBe(422)
    expect(await markSent.json()).toMatchObject({ code: 'PURCHASE_ORDER_NO_ITEMS' })

    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })
})
