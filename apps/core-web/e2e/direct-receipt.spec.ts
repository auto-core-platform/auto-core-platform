import { expect, test, type Page, type Route } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import {
  createMockInventoryItem,
  createMockListResponse,
  createMockPurchaseOrder,
  createMockVendor,
  createMockWorkshopOrder,
} from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'

const vendor = createMockVendor({ id: 'vendor-hose', name: 'Birner Teile' })
const job = createMockWorkshopOrder({ id: 'ws-hose', order_number: 'WO-2026-0901', status: 'IN_PROGRESS' })
const hose = createMockInventoryItem({ id: 'part-hose', name: 'Kühlerschlauch', sku: 'KS-100', unit: 'pcs' })
const order = createMockPurchaseOrder({
  id: 'po-direct',
  order_number: 'PO-2026-0042',
  status: 'COMPLETED',
  vendor_id: vendor.id,
  vendor,
  without_order: true,
  items: [],
})

const json = (body: unknown, status = 200) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockFlow(page: Page) {
  const bookings: unknown[] = []
  const api = (path: string, body: unknown) => page.route(AutoCorePage.apiRouteMatcher(path), json(body))
  await mockScopeContextHandshake(page)
  await api('/api/me/sites', [])
  await api('/api/vendors', createMockListResponse([vendor]))
  await api('/api/inventory/locations', [])
  await api('/api/inventory', createMockListResponse([hose]))
  await api(`/api/workshop/orders/${job.id}`, job)
  await api(`/api/purchase-orders/${order.id}`, order)
  await api(`/api/purchase-orders/${order.id}/receipts`, [])
  await api(`/api/vendors/${vendor.id}/unbilled-receipts`, [])
  await api('/api/purchase-orders/direct-receipt/check', {
    duplicate: null,
    openLines: [
      {
        catalogItemId: hose.id,
        purchaseOrderItemId: 'poi-open',
        purchaseOrderId: 'po-open',
        orderNumber: 'PO-2026-0040',
        openQuantity: 2,
        jobOrderNumber: null,
        salesOrderNumber: null,
        unitCost: 7,
      },
    ],
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/direct-receipt'), async (route) => {
    bookings.push(route.request().postDataJSON())
    await json({ orders: [{ id: order.id, orderNumber: order.order_number }] }, 201)(route)
  })
  return { bookings }
}

test.describe('AUT-4595: goods without a purchase order', () => {
  test.use({ viewport: { width: 375, height: 1100 } })

  test('WHEN a hose for a job is entered on a phone THEN it is booked from one page', async ({ page }, testInfo) => {
    const { bookings } = await mockFlow(page)
    await page.goto(`/purchase-orders/without-order?workshopOrderId=${job.id}`)

    await expect(page.getByTestId('direct-job')).toContainText('WO-2026-0901')
    await page.getByRole('option', { name: /Birner Teile/ }).click()
    await page.getByLabel('Lieferschein-Nr.').fill('LS-4711')
    await page.getByLabel('Teil hinzufügen').fill('Schlauch')
    await page.getByRole('button', { name: /Kühlerschlauch/ }).click()

    const book = page.getByRole('button', { name: 'Ware buchen' })
    await expect(book).toBeEnabled()
    await testInfo.attach('direct-receipt-new-screen-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await book.click()
    const dialog = page.getByRole('dialog', { name: 'Gehört das zu einer Bestellung?' })
    await expect(dialog.getByRole('radio', { name: 'Neue Bestellung' })).toBeChecked()
    await dialog.getByText('PO-2026-0040 · offen 2').click()
    await expect(dialog.getByText('Wird nicht für den Auftrag reserviert')).toBeVisible()
    await testInfo.attach('direct-receipt-match-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByText('Neue Bestellung').click()
    await dialog.getByRole('button', { name: 'Ware buchen' }).click()

    await expect(page).toHaveURL(/\/purchase-orders\/po-direct/)
    await expect(page.getByText('Ohne Bestellung')).toBeVisible()
    expect(bookings).toEqual([
      expect.objectContaining({
        vendorId: vendor.id,
        deliveryNoteNumber: 'LS-4711',
        workshopOrderId: job.id,
        lines: [{ catalogItemId: hose.id, quantity: 1 }],
      }),
    ])
    await testInfo.attach('direct-receipt-booked-order-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
