import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { InvoicePaymentPOM } from './pom/InvoicePaymentPOM'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import { heightOf } from './utils/height-of'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { openOrderMenu } from './utils/workshop-order-page'

/**
 * AUT-2650, AUT-3325: "Fahrzeug übergeben" on the completed or invoiced order, the paid invoice, the pickup card of the board and in Strg+K. The handover is a
 * date on the order: independent of invoice and payment, only the note "Rechnung offen" shows. The API is mocked; the
 * backend contract (409 per status, 403 for TECH, audit) is covered by apps/core-api/test/workshop-order-handover.
 */

const ORDER_ID = 'order-handover'
const HANDED_OVER_AT = '2026-12-14T18:22:00.000Z'
const PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…'
const ACTION = 'Fahrzeug übergeben'
const REVERT = 'Übergabe zurücknehmen'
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
  const state = { handovers: 0, reverts: 0, handedOver: false }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(
      json({
        ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0096', status: 'COMPLETED', customer }),
        invoice: invoice ? { id: 'inv-1', ...invoice } : null,
        vehicle_handed_over_at: state.handedOver ? HANDED_OVER_AT : null,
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
  await mockHandover(page, state)
  return state
}

type HandoverState = { handovers: number; reverts: number; handedOver: boolean }

/** POST records the handover, DELETE takes it back. */
async function mockHandover(page: Page, state: HandoverState) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/handover`), async (route) => {
    if (route.request().method() === 'DELETE') {
      state.reverts += 1
      state.handedOver = false
      await route.fulfill({ status: 204 })
      return
    }
    state.handovers += 1
    state.handedOver = true
    await route.fulfill(json({ orderId: ORDER_ID, vehicleHandedOverAt: HANDED_OVER_AT, vehicleHandedOverBy: 'user-1' }))
  })
}

async function mockBoard(page: Page, pickup = { status: 'COMPLETED', invoiceState: 'DRAFT' }) {
  const state: HandoverState = { handovers: 0, reverts: 0, handedOver: false }
  const completed = {
    id: ORDER_ID,
    orderNumber: 'WO-2026-0096',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Porsche', model: '911', year: 2020, plate: 'W-911PS' },
    completedAt: '2026-12-14T17:00:00.000Z',
    ...pickup,
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
    route.fulfill(json({ data: [], completed: state.handedOver ? [] : [completed] })),
  )
  // Read before the handover, to ask about open safety defects first (AUT-3197).
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(json(createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0096', status: pickup.status }))),
  )
  await mockHandover(page, state)
  return state
}

const INVOICE_ID = 'inv-handover'

/**
 * Mocks an order with its invoice. By default it is INVOICED with an ISSUED invoice; with `draft` it starts COMPLETED
 * until the invoice is issued in the UI. A bank transfer on the invoice page sets PAID.
 * `handoverFails` answers the handover POST with a 409.
 */
async function mockInvoicedOrder(page: Page, { draft = false, paid = false, handoverFails = false } = {}) {
  const customer = createMockCustomer({ email: 'kundin@example.com', contact_email_ok: true })
  const state = { issued: !draft, paid, handovers: 0, reverts: 0, handedOver: false }
  const invoiceStatus = () => {
    if (!state.issued) return 'DRAFT'
    return state.paid ? 'PAID' : 'ISSUED'
  }
  await mockScopeContextHandshake(page)
  const mock = (path: string, body: () => unknown, status = 200) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body(), status)))
  await mock('/api/me/sites', () => [])
  await mock('/api/saved-views', () => ({ data: [] }))
  await mock(`/api/workshop/orders/${ORDER_ID}`, () => ({
    ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0066', status: state.issued ? 'INVOICED' : 'COMPLETED', customer }),
    invoice: { id: INVOICE_ID, status: invoiceStatus() },
    vehicle_handed_over_at: state.handedOver ? HANDED_OVER_AT : null,
  }))
  await mock(`/api/workshop/orders/${ORDER_ID}/estimates`, () => ({ data: [] }))
  await mock(`/api/workshop/orders/${ORDER_ID}/communications`, () => ({ data: [] }))
  await mock(`/api/customers/${customer.id}`, () => customer)
  const invoice = () => ({
    id: INVOICE_ID,
    status: invoiceStatus(),
    invoice_number: state.issued ? 'RE-2026-0066' : null,
    draft_number: 'RE-D-66',
    date: '2026-09-21T00:00:00.000Z',
    due_date: '2026-10-05T00:00:00.000Z',
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    outstanding_amount: state.paid ? '0.00' : '120.00',
    tax_mode: 'STANDARD',
    workshop_order_id: ORDER_ID,
    customer_id: customer.id,
    customer,
    items: [],
  })
  await mock(`/api/sales/invoices/${INVOICE_ID}`, invoice)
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
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/issue`), (route) => {
    state.issued = true
    return route.fulfill(json(invoice()))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/transfer-payments`), (route) => {
    state.paid = true
    return route.fulfill(json(settlement(), 201))
  })
  if (handoverFails) {
    await mock(
      `/api/workshop/orders/${ORDER_ID}/handover`,
      () => ({ statusCode: 409, code: 'WORKSHOP_ORDER_HANDOVER_NOT_COMPLETED', message: 'not completed' }),
      409,
    )
  } else {
    await mockHandover(page, state)
  }
  return state
}

async function openPalette(page: Page) {
  await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.getByPlaceholder(PLACEHOLDER)
  await expect(input).toBeVisible()
  return input
}

/** "Fahrzeug übergeben" stands in the "⋯" of the order header; an unpaid invoice is a note below it. */
async function openHandoverEntry(page: Page) {
  return (await openOrderMenu(page)).getByRole('menuitem', { name: ACTION })
}

for (const viewport of VIEWPORTS) {
  test.describe(`AUT-2650, AUT-3325 vehicle handover at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('WHEN a completed order is handed over THEN the order shows "Übergeben" with the time and the action is gone', async ({ page }, testInfo) => {
      const state = await mockOrder(page, { status: 'PAID' })
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const entry = await openHandoverEntry(page)
      await expect(entry).toBeVisible()
      await expect(entry).not.toContainText('Rechnung offen')
      await entry.click()

      await expect(page.getByTestId('order-handed-over')).toContainText(/Übergeben\s*14\.12\.2026, \d{2}:\d{2}/)
      await expect(await openHandoverEntry(page)).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect.poll(() => state.handovers).toBe(1)
      await page.getByTestId('order-handed-over').scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-done-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the invoice is missing THEN the handover works and only "Rechnung offen" shows', async ({ page }, testInfo) => {
      const state = await mockOrder(page, null)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const button = await openHandoverEntry(page)
      await expect(button).toBeEnabled()
      await expect(button).toContainText('Rechnung offen')
      if (viewport.width === 375) await expectNoPageScroll(page)
      await testInfo.attach(`vehicle-handover-invoice-open-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await button.click()
      await expect(page.getByTestId('order-handed-over')).toBeVisible()
      expect(state.handovers).toBe(1)
    })

    test('WHEN the invoice is an unpaid draft THEN the handover is not blocked and "Rechnung offen" shows', async ({ page }, testInfo) => {
      const state = await mockOrder(page, { status: 'DRAFT' })
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const button = await openHandoverEntry(page)
      await expect(button).toBeEnabled()
      await expect(button).toContainText('Rechnung offen')
      await testInfo.attach(`vehicle-handover-invoice-unpaid-open-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await button.click()
      await expect(page.getByTestId('order-handed-over')).toBeVisible()
      await expect.poll(() => state.handovers).toBe(1)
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

      const button = await openHandoverEntry(page)
      await expect(button).toBeEnabled()
      await expect(button).toContainText('Rechnung offen')
      await testInfo.attach(`vehicle-handover-invoiced-order-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await button.click()
      await expect(page.getByTestId('order-handed-over')).toContainText('Übergeben')
      expect(state.handovers).toBe(1)
      // An invoiced order refuses the undo (AUT-3750): neither the toast nor the menu offers it.
      const toast = page.locator('[data-sonner-toast]')
      await expect(toast).toBeVisible()
      await expect(toast.getByRole('button', { name: 'Rückgängig' })).toHaveCount(0)
      await expect((await openOrderMenu(page)).getByRole('menuitem', { name: REVERT })).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.getByTestId('order-handed-over').scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-invoiced-no-undo-de-${viewport.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    })

    test('WHEN a completed order is invoiced and paid THEN the invoice offers the handover and the order shows "Übergeben"', async ({ page }, testInfo) => {
      // The order page reads far more than this flow mocks, so only crashes count.
      const crashes: string[] = []
      page.on('pageerror', (error) => crashes.push(error.message))
      const state = await mockInvoicedOrder(page, { draft: true })
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      // Abgeschlossen: issue the invoice on the order.
      await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()
      await page.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()

      // Verrechnet: the action must still be there.
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(page.getByText('Verrechnet').filter({ visible: true }).first()).toBeVisible()
      // Issuing closes the billing panel, which covered the header.
      await expect(page.getByRole('button', { name: deWorkshop.checkout.close, exact: true })).toHaveCount(0)
      await expect(await openHandoverEntry(page)).toBeVisible()
      await testInfo.attach(`vehicle-handover-after-issue-de-${viewport.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

      await new AutoCorePage(page, 'Invoice').navigate(`/sales/invoices/${INVOICE_ID}`)
      const invoicePage = new RecordPagePOM(page)
      await invoicePage.expectNotOffered('workOrder.vehicleHandover')
      await new InvoicePaymentPOM(page).step('invoice.recordTransfer').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Betrag (EUR)').fill('120,00')
      await dialog.getByLabel('Referenz', { exact: true }).fill('Theke')
      await dialog.getByRole('button', { name: 'Erfassen' }).click()

      const button = await invoicePage.step('workOrder.vehicleHandover')
      await expect(button).toHaveText(ACTION)
      await expect(invoicePage.mainAction).toHaveAttribute('data-action-id', 'workOrder.vehicleHandover')
      // The success toast of the transfer slides in from outside the screen.
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
      await expectNoPageScroll(page)
      // A finger needs 44 px; with a mouse the main button of the page kit is 36 px high.
      await expect.poll(async () => Math.round((await button.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(viewport.width < 768 ? 44 : 36)
      await button.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-invoice-next-step-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await button.click()
      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
      await expect(page.getByTestId('order-handed-over')).toContainText(/Übergeben\s*14\.12\.2026, \d{2}:\d{2}/)
      await expect(await openHandoverEntry(page)).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect.poll(() => state.handovers).toBe(1)
      await page.getByTestId('order-handed-over').scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-after-payment-done-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(crashes).toEqual([])
    })

    test('WHEN the handover of an invoiced order fails THEN no handover shows and the action stays', async ({ page }, testInfo) => {
      await mockInvoicedOrder(page, { paid: true, handoverFails: true })
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      await (await openHandoverEntry(page)).click()
      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toContainText('verrechneten Auftrag')
      await expect(page.getByTestId('order-handed-over')).toHaveCount(0)
      await expect(await openHandoverEntry(page)).toBeVisible()
      await testInfo.attach(`vehicle-handover-invoiced-error-de-${viewport.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    })

    test('WHEN a completed order is on the board THEN the pickup card hands it over and the order leaves the section', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockBoard(page)
      await new AutoCorePage(page, 'Board').navigate('/workshop/board')

      const card = page.getByTestId(`board-completed-card-${ORDER_ID}`)
      await expect(card).toBeVisible()
      // AUT-3738: a draft does not move the car out of the column; the card names the state.
      await expect(page.getByTestId(`board-completed-invoice-${ORDER_ID}`)).toHaveText('Entwurf')
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-board-card-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await card.getByRole('button', { name: ACTION }).click()
      await expect(card).toHaveCount(0)
      await expect(page.getByTestId('board-column-completed')).toContainText('Keine fertigen Autos')
      await testInfo.attach(`vehicle-handover-board-section-empty-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN an invoiced car is on the board THEN the pickup card hands it over and it leaves the column (AUT-3738)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockBoard(page, { status: 'INVOICED', invoiceState: 'OPEN' })
      await new AutoCorePage(page, 'Board').navigate('/workshop/board')

      const card = page.getByTestId(`board-completed-card-${ORDER_ID}`)
      await expect(card).toBeVisible()
      await expect(page.getByTestId(`board-completed-invoice-${ORDER_ID}`)).toHaveText('Rechnung offen')
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-board-invoiced-card-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await card.getByRole('button', { name: ACTION }).click()
      await expect(card).toHaveCount(0)
      await expect(page.getByTestId('board-column-completed')).toContainText('Keine fertigen Autos')
      // An invoiced order refuses the undo (AUT-3750), so the toast does not offer it.
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'W-911PS übergeben.' })
      await expect(toast).toBeVisible()
      await expect(toast.getByRole('button', { name: 'Rückgängig' })).toHaveCount(0)
      await testInfo.attach(`vehicle-handover-board-invoiced-done-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN "Rückgängig" is used in the toast THEN the named car is back in the pickup section', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const state = await mockBoard(page)
      await new AutoCorePage(page, 'Board').navigate('/workshop/board')

      const card = page.getByTestId(`board-completed-card-${ORDER_ID}`)
      await card.getByRole('button', { name: ACTION }).click()
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'W-911PS übergeben.' })
      const undo = toast.getByRole('button', { name: 'Rückgängig' })
      await expect(undo).toBeVisible()
      await expect(card).toHaveCount(0)
      // Toast buttons are touch-sized on phones; the desktop toast is shared and unchanged.
      if (viewport.width === 375) expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`vehicle-handover-undo-toast-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await undo.click()
      await expect(card).toBeVisible()
      expect(state.reverts).toBe(1)
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-handover-undone-board-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN the handover is undone on the order THEN it can be handed over again and the history shows the field', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const state = await mockOrder(page, null)
      state.handedOver = true
      const row = {
        id: 'h1', tenantId: 'tenant-1', action: 'UPDATE', actorUserId: 'user-anna', actorName: 'Anna Huber', actorRole: 'ADMIN',
        actorType: 'USER', requestId: 'req-1', source: 'workshop-order-vehicle-handover', ipAddress: null, userAgent: null,
        entityType: 'WorkshopOrder', entityId: ORDER_ID, entityLabel: 'WO-2026-0096', entityDeleted: false, redactedFields: [],
        before: { vehicle_handed_over_at: HANDED_OVER_AT }, after: { vehicle_handed_over_at: null }, diff: null,
        changedFields: ['vehicle_handed_over_at'], occurredAt: '2026-12-14T18:30:00.000Z',
      }
      await page.route(/\/api\/audit-logs\/integrity$/, (route) =>
        route.fulfill(json({ status: 'OK', checkedEntries: 1, checkedAt: '2026-12-14T18:30:00.000Z', firstBrokenIndex: null, retentionYears: 7 })),
      )
      await page.route(/\/api\/audit-logs\/entity-types$/, (route) => route.fulfill(json({ data: ['WorkshopOrder'] })))
      await page.route(/\/api\/audit-logs(\?.*)?$/, (route) =>
        route.fulfill(json({ data: [row], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } })),
      )
      await page.route(/\/api\/tenant-members(\?.*)?$/, (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })))
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      const revert = (await openOrderMenu(page)).getByRole('menuitem', { name: REVERT })
      await expect(revert).toBeVisible()
      await expect.poll(heightOf(revert)).toBeGreaterThanOrEqual(44)
      if (viewport.width === 375) await expectNoPageScroll(page)
      await testInfo.attach(`vehicle-handover-revert-action-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await revert.click()
      await expect(page.getByTestId('order-handed-over')).toHaveCount(0)
      await expect(await openHandoverEntry(page)).toBeVisible()
      expect(state.reverts).toBe(1)
      await testInfo.attach(`vehicle-handover-reverted-order-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('menuitem', { name: deCommon.actions.auditHistory }).click()
      await page.getByRole('button', { name: /Details zu UPDATE Werkstattauftrag/ }).filter({ visible: true }).click()
      await expect(page.getByText('Fahrzeug übergeben am').filter({ visible: true }).first()).toBeVisible()
      await testInfo.attach(`vehicle-handover-revert-history-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      // The order page shell calls many endpoints this spec does not mock; only the tested flow counts.
      expect(errors.filter((error) => error.endsWith('/handover') || error.startsWith('pageerror'))).toEqual([])
    })

    test('WHEN the server refuses the revert THEN the reason shows and the order stays handed over', async ({ page }, testInfo) => {
      const state = await mockOrder(page, null)
      state.handedOver = true
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/handover`), (route) =>
        route.fulfill(json({ code: 'WORKSHOP_ORDER_HANDOVER_REVERT_INVOICED', message: 'invoiced' }, 409)),
      )
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      await (await openOrderMenu(page)).getByRole('menuitem', { name: REVERT }).click()
      await expect(page.getByText('Die Übergabe eines verrechneten Auftrags lässt sich nicht zurücknehmen.')).toBeVisible()
      await expect(page.getByTestId('order-handed-over')).toBeVisible()
      await testInfo.attach(`vehicle-handover-revert-refused-de-${viewport.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    })
  })
}

test.describe('AUT-3197 handover of a car with a safety defect', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the car has an open safety defect THEN the order warns at the top and the handover asks "Kunde informiert?"', async ({ page }, testInfo) => {
    const defect = {
      id: 'defect-1',
      workshop_task_id: 'task-1',
      finding_text: 'Traggelenk links ausgeschlagen',
      customer_informed: null,
      created_at: '2026-12-14T16:00:00.000Z',
    }
    const errors = trackErrors(page)
    const bodies: unknown[] = []
    await mockOrder(page, null)
    // Registered after mockOrder, so these two answers win.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill(
        json({
          ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0096', status: 'COMPLETED' }),
          openSafetyDefects: bodies.length > 0 ? [] : [defect],
          vehicle_handed_over_at: bodies.length > 0 ? HANDED_OVER_AT : null,
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/handover`), (route) => {
      bodies.push(route.request().postDataJSON())
      return route.fulfill(json({ orderId: ORDER_ID, vehicleHandedOverAt: HANDED_OVER_AT, vehicleHandedOverBy: 'user-1' }))
    })
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

    await expect(page.getByTestId('safety-defect-warning')).toContainText('Traggelenk links ausgeschlagen')
    await (await openHandoverEntry(page)).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('radio', { name: 'Ja' }).check()
    await dialog.getByRole('textbox', { name: /Informierte Person/ }).fill('Max Muster')
    await expectNoPageScroll(page)
    await testInfo.attach('vehicle-handover-safety-question-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Übergeben' }).click()
    await expect(page.getByTestId('order-handed-over')).toBeVisible()
    await expect(page.getByTestId('safety-defect-warning')).toHaveCount(0)
    expect(bodies).toEqual([{ safetyDefectAnswer: { customerInformed: true, informedName: 'Max Muster' } }])
    // The order page shell calls many endpoints this spec does not mock; only the tested flow counts.
    expect(errors.filter((error) => error.endsWith('/handover') || error.startsWith('pageerror'))).toEqual([])
  })
})

/** Presses Tab until the control has the focus. */
async function tabTo(page: Page, target: ReturnType<Page['getByRole']>) {
  await expect(async () => {
    await page.keyboard.press('Tab')
    await expect(target).toBeFocused({ timeout: 100 })
  }).toPass()
}

test.describe('AUT-4738 invoice, payment and handover in one dialog', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('WHEN the customer pays nothing THEN "Abschließen" names the draft that stays and has no payment part', async ({ page }, testInfo) => {
    await mockOrder(page, null)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/workshop-orders/${ORDER_ID}/checkout`), (route) =>
      route.fulfill(
        json({
          siteId: 'site-1',
          recipientName: 'Erika Muster',
          recipientEmail: null,
          gross: '0.00',
          downPayments: '0.00',
          amountToPay: '0.00',
          paymentWay: null,
          registers: [],
          blockers: [],
          invoice: null,
          createsDrafts: true,
          openDrafts: [{ costBearer: 'WARRANTY', gross: '312.00' }],
        }),
      ),
    )
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

    await page.getByRole('button', { name: deWorkshop.checkoutPay.close, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('checkout-open-drafts')).toContainText('bleibt als Entwurf')
    await expect(dialog.getByTestId('checkout-amount')).toHaveCount(0)
    await expect(dialog.getByRole('checkbox', { name: ACTION })).not.toBeChecked()
    await expectNoPageScroll(page)
    await testInfo.attach('aut-4738-close-dialog-de-390', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })

  test('WHEN only the keyboard is used THEN a finished order is invoiced, paid and handed over on the order page', async ({ page }, testInfo) => {
    const crashes: string[] = []
    page.on('pageerror', (error) => crashes.push(error.message))
    const state = await mockInvoicedOrder(page, { draft: true })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/workshop-orders/${ORDER_ID}/checkout`), (route) =>
      route.fulfill(
        json({
          siteId: 'site-1',
          recipientName: 'Erika Muster',
          recipientEmail: null,
          gross: '120.00',
          downPayments: '0.00',
          amountToPay: state.paid ? '0.00' : '120.00',
          paymentWay: 'EXTERNAL_KASSE',
          registers: [],
          blockers: [],
          invoice: { id: INVOICE_ID, number: null, status: state.issued ? 'ISSUED' : 'DRAFT' },
          createsDrafts: false,
          openDrafts: [{ costBearer: 'WARRANTY', gross: '312.00' }],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      state.paid = true
      return route.fulfill(json({ payment: { status: 'SETTLED_EXTERNAL' } }, 201))
    })
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await expect(page.getByRole('button', { name: deWorkshop.checkoutPay.pay })).toBeVisible()
    // The way without a payment stays, for account customers and leasing.
    await expect(page.getByRole('button', { name: deWorkshop.checkoutPay.invoiceOnly })).toBeVisible()

    const input = await openPalette(page)
    await input.fill(deWorkshop.checkoutPay.pay)
    await expect(page.getByRole('option', { name: deWorkshop.checkoutPay.pay })).toBeVisible()
    await page.keyboard.press('Enter')

    const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('checkout-amount') })
    await expect(dialog.getByTestId('checkout-open-drafts')).toContainText('bleibt als Entwurf')
    await expectNoPageScroll(page)
    const take = dialog.getByRole('button', { name: deFinance.register.take })
    await expect.poll(heightOf(take)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut-4738-checkout-dialog-de-390', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    await tabTo(page, dialog.getByLabel(deFinance.settlement.externalReceiptNo))
    await page.keyboard.type('K-100')
    await page.keyboard.press('Enter')

    const done = page.getByRole('dialog')
    const handover = done.getByRole('checkbox', { name: ACTION })
    await expect(handover).not.toBeChecked()
    await tabTo(page, handover)
    await page.keyboard.press('Space')
    await expect(handover).toBeChecked()
    await testInfo.attach('aut-4738-paid-handover-step-de-390', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    await tabTo(page, done.getByRole('button', { name: deFinance.register.receipt.done }))
    await page.keyboard.press('Enter')

    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByTestId('order-handed-over')).toContainText('Übergeben')
    await expect.poll(() => state.handovers).toBe(1)
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
    expect(crashes).toEqual([])
  })
})
