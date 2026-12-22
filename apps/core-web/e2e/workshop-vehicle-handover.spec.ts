import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-2650, AUT-3325: "Fahrzeug übergeben" on the completed or invoiced order, the paid invoice, the pickup card of the board and in Strg+K. The handover is a
 * date on the order: independent of invoice and payment, only the note "Rechnung offen" shows. The API is mocked; the
 * backend contract (409 per status, 403 for TECH, audit) is covered by apps/core-api/test/workshop-order-handover.
 */

const ORDER_ID = 'order-handover'
const HANDED_OVER_AT = '2026-12-14T18:22:00.000Z'
const PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…'
const ACTION = 'Fahrzeug übergeben'
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

type InvoiceState = { status: string } | null

/** Mocks the order page; the order flips to "handed over" once the POST arrived. */
async function mockOrder(page: Page, invoice: InvoiceState) {
  const customer = createMockCustomer({ email: 'kundin@example.com', contact_email_ok: true })
  const state = { handovers: 0 }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(
      json({
        ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0096', status: 'COMPLETED', customer }),
        invoice: invoice ? { id: 'inv-1', ...invoice } : null,
        vehicle_handed_over_at: state.handovers > 0 ? HANDED_OVER_AT : null,
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(json(customer)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/handover`), async (route) => {
    state.handovers += 1
    await route.fulfill(
      json({ orderId: ORDER_ID, vehicleHandedOverAt: HANDED_OVER_AT, vehicleHandedOverBy: 'user-1' }),
    )
  })
  return state
}

const INVOICE_ID = 'inv-handover'

/**
 * Mocks the invoiced order and its invoice: ISSUED until the bank transfer is recorded on the invoice page, then PAID.
 * `handoverFails` answers the handover POST with a 409.
 */
async function mockInvoicedOrder(page: Page, { paid = false, handoverFails = false } = {}) {
  const customer = createMockCustomer({ email: 'kundin@example.com', contact_email_ok: true })
  const state = { paid, handovers: 0 }
  const invoiceStatus = () => (state.paid ? 'PAID' : 'ISSUED')
  await mockScopeContextHandshake(page)
  const mock = (path: string, body: () => unknown, status = 200) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body(), status)))
  await mock('/api/me/sites', () => [])
  await mock('/api/saved-views', () => ({ data: [] }))
  await mock(`/api/workshop/orders/${ORDER_ID}`, () => ({
    ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0066', status: 'INVOICED', customer }),
    invoice: { id: INVOICE_ID, status: invoiceStatus() },
    vehicle_handed_over_at: state.handovers > 0 ? HANDED_OVER_AT : null,
  }))
  await mock(`/api/workshop/orders/${ORDER_ID}/estimates`, () => ({ data: [] }))
  await mock(`/api/workshop/orders/${ORDER_ID}/communications`, () => ({ data: [] }))
  await mock(`/api/customers/${customer.id}`, () => customer)
  await mock(`/api/sales/invoices/${INVOICE_ID}`, () => ({
    id: INVOICE_ID,
    status: invoiceStatus(),
    invoice_number: 'RE-2026-0066',
    date: '2026-09-21T00:00:00.000Z',
    due_date: '2026-10-05T00:00:00.000Z',
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    tax_mode: 'STANDARD',
    workshop_order_id: ORDER_ID,
    customer_id: customer.id,
    customer,
    items: [],
  }))
  await mock(`/api/invoices/${INVOICE_ID}/credit-notes`, () => ({
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '120.00',
    creditNotes: [],
    remainingLines: [],
  }))
  const settlement = () => ({
    invoiceId: INVOICE_ID,
    invoiceStatus: invoiceStatus(),
    rksvMode: 'OFF',
    outstanding: state.paid ? '0.00' : '120.00',
    payment: null,
    bankPayments: [],
  })
  await mock(`/api/invoices/${INVOICE_ID}/settlement`, settlement)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/transfer-payments`), (route) => {
    state.paid = true
    return route.fulfill(json(settlement(), 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/handover`), (route) => {
    if (handoverFails) return route.fulfill(json({ statusCode: 409, message: 'Conflict' }, 409))
    state.handovers += 1
    return route.fulfill(
      json({ orderId: ORDER_ID, vehicleHandedOverAt: HANDED_OVER_AT, vehicleHandedOverBy: 'user-1' }),
    )
  })
  return state
}

async function openPalette(page: Page) {
  await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.getByPlaceholder(PLACEHOLDER)
  await expect(input).toBeVisible()
  return input
}

for (const viewport of VIEWPORTS) {
  test.describe(`AUT-2650 vehicle handover at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('WHEN a completed order is handed over THEN the order shows "Übergeben" with the time and the action is gone', async ({ page }, testInfo) => {
      const state = await mockOrder(page, { status: 'PAID' })
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const button = page.getByRole('button', { name: ACTION })
      await expect(button).toBeVisible()
      await expect(page.getByTestId('order-handover-invoice-open')).toHaveCount(0)
      await button.click()

      await expect(page.getByTestId('order-handed-over')).toContainText(/Übergeben 14\.12\.2026, \d{2}:\d{2}/)
      await expect(page.getByRole('button', { name: ACTION })).toHaveCount(0)
      expect(state.handovers).toBe(1)
      await page.getByTestId('order-handed-over').scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-done-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the invoice is missing THEN the handover works and only "Rechnung offen" shows', async ({ page }, testInfo) => {
      const state = await mockOrder(page, null)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const button = page.getByRole('button', { name: ACTION })
      await expect(button).toBeEnabled()
      await expect(page.getByTestId('order-handover-invoice-open')).toHaveText('Rechnung offen')
      if (viewport.width === 375) await expectNoPageScroll(page)
      await button.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-invoice-open-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await button.click()
      await expect(page.getByTestId('order-handed-over')).toBeVisible()
      expect(state.handovers).toBe(1)
    })

    test('WHEN the invoice is an unpaid draft THEN the handover is not blocked and "Rechnung offen" shows', async ({ page }, testInfo) => {
      const state = await mockOrder(page, { status: 'DRAFT' })
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const button = page.getByRole('button', { name: ACTION })
      await expect(button).toBeEnabled()
      await expect(page.getByTestId('order-handover-invoice-open')).toHaveText('Rechnung offen')
      await button.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-invoice-unpaid-open-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await button.click()
      await expect(page.getByTestId('order-handed-over')).toBeVisible()
      expect(state.handovers).toBe(1)
      await page.getByTestId('order-handed-over').scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-invoice-unpaid-done-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the order is open THEN "Fahrzeug übergeben" is in Strg+K and records the handover', async ({ page }, testInfo) => {
      const state = await mockOrder(page, null)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const input = await openPalette(page)
      await input.fill('übergeben')
      const entry = page.getByRole('option', { name: ACTION })
      await expect(entry).toBeVisible()
      await entry.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-palette-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await entry.click()
      await expect(page.getByTestId('order-handed-over')).toBeVisible()
      expect(state.handovers).toBe(1)
    })

    test('WHEN the order is invoiced and unpaid THEN "Fahrzeug übergeben" is still offered and records the handover', async ({ page }, testInfo) => {
      const state = await mockInvoicedOrder(page)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const button = page.getByRole('button', { name: ACTION })
      await expect(page.getByTestId('order-handover-invoice-open')).toHaveText('Rechnung offen')
      await button.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-invoiced-order-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await button.click()
      await expect(page.getByTestId('order-handed-over')).toContainText('Übergeben')
      expect(state.handovers).toBe(1)
    })

    test('WHEN the payment is recorded on the invoice THEN it offers the handover and the order shows "Übergeben"', async ({ page }, testInfo) => {
      // The order page reads far more than this flow mocks, so only crashes count.
      const crashes: string[] = []
      page.on('pageerror', (error) => crashes.push(error.message))
      const state = await mockInvoicedOrder(page)
      await new AutoCorePage(page, 'Invoice').navigate(`/sales/invoices/${INVOICE_ID}`)

      const card = page.getByTestId('invoice-handover-card')
      await expect(page.getByRole('button', { name: 'Überweisung erfassen' })).toBeVisible()
      await expect(card).toHaveCount(0)
      await page.getByRole('button', { name: 'Überweisung erfassen' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Betrag (EUR)').fill('120,00')
      await dialog.getByLabel('Referenz', { exact: true }).fill('Theke')
      await dialog.getByRole('button', { name: 'Erfassen' }).click()

      const button = card.getByRole('button', { name: ACTION })
      await expect(button).toBeVisible()
      // The success toast of the transfer slides in from outside the screen.
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
      await expectNoPageScroll(page)
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await button.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-invoice-next-step-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await button.click()
      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
      await expect(page.getByTestId('order-handed-over')).toContainText(/Übergeben 14\.12\.2026, \d{2}:\d{2}/)
      await expect(page.getByRole('button', { name: ACTION })).toHaveCount(0)
      expect(state.handovers).toBe(1)
      await page.getByTestId('order-handed-over').scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-after-payment-done-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(crashes).toEqual([])
    })

    test('WHEN the handover of an invoiced order fails THEN no handover shows and the action stays', async ({ page }, testInfo) => {
      await mockInvoicedOrder(page, { paid: true, handoverFails: true })
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      await page.getByRole('button', { name: ACTION }).click()
      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
      await expect(page.getByTestId('order-handed-over')).toHaveCount(0)
      await expect(page.getByRole('button', { name: ACTION })).toBeVisible()
      await testInfo.attach(`vehicle-handover-invoiced-error-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a completed order is on the board THEN the pickup card hands it over and the order leaves the section', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      let handedOver = false
      const completed = {
        id: ORDER_ID,
        orderNumber: 'WO-2026-0096',
        customer: null,
        vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-1234AB' },
        completedAt: '2026-12-14T17:00:00.000Z',
      }
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
        route.fulfill(json({ data: [], completed: handedOver ? [] : [completed] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/handover`), async (route) => {
        handedOver = true
        await route.fulfill(json({ orderId: ORDER_ID, vehicleHandedOverAt: HANDED_OVER_AT, vehicleHandedOverBy: 'user-1' }))
      })
      await new AutoCorePage(page, 'Board').navigate('/workshop/board')

      const card = page.getByTestId(`board-completed-card-${ORDER_ID}`)
      await expect(card).toBeVisible()
      await expect(page.getByTestId(`board-completed-invoice-open-${ORDER_ID}`)).toHaveText('Rechnung offen')
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-board-card-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await card.getByRole('button', { name: ACTION }).click()
      await expect(card).toHaveCount(0)
      await expect(page.getByTestId('board-column-completed')).toContainText('Keine fertigen Autos')
      await testInfo.attach(`vehicle-handover-board-section-empty-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
