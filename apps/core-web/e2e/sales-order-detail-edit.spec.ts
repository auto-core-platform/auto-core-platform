import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { InvoicePaymentPOM } from './pom/InvoicePaymentPOM'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockInventoryItem, createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { heightOf } from './utils/height-of'
import { mockSalesOrderSurroundings } from './utils/mock-sales-order-surroundings'
import { settledBoxes } from './utils/settled-boxes'
import { removeLine } from './utils/sales-order-more-menu'
import { RecordPagePOM } from './pom/RecordPagePOM'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

// AUT-3359: order lines ask for the site stock; an empty answer leaves the figures of the part search.
test.beforeEach(({ page }) => mockSalesOrderSurroundings(page))

const PHONE = { width: 375, height: 812 }
const ORDER_ID = 'so-detail-edit'

type Line = {
  id: string
  catalog_item_id: string | null
  catalog_item?: { sku: string }
  description: string
  quantity: string
  unit_price: string
  total: string
  tax_rate: string
  picked_quantity: string
}
type Patch = { items: Array<Record<string, unknown>> }

const line = (id: string, description: string, quantity: number, price: number): Line => ({
  id,
  catalog_item_id: null,
  description,
  quantity: String(quantity),
  unit_price: String(price),
  total: String(quantity * price),
  tax_rate: '20',
  picked_quantity: '0',
})

/** Collects page errors, console errors and failed order/inventory calls of the flow. */
function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    // Failed requests are reported by the response listener below, only for the endpoints of this flow.
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('response', (res) => {
    if (/\/api\/(sales-orders|inventory)/.test(res.url()) && res.status() >= 400 && res.request().method() !== 'PATCH') {
      errors.push(`${res.status()} ${res.url()}`)
    }
  })
  return errors
}

/** Stateful sales order API: the PATCH replaces the lines like the real diff-based update. */
async function mockOrder(
  page: Page,
  options: {
    overrides?: Record<string, unknown>
    lines: Line[]
    patches?: Patch[]
    failPatch?: boolean | (() => boolean)
    /** PATCH is rejected because an invoice was created in the meantime (AUT-3357). */
    invoicedMeanwhile?: boolean
    events?: string[]
  },
) {
  const { overrides = {}, patches = [], failPatch = false, invoicedMeanwhile = false, events } = options
  const part = createMockInventoryItem({ id: 'part-1', sku: 'OIL-2', name: 'Motoroil', price: 25 })
  let items = options.lines
  const order = () => ({
    ...createMockSalesOrder({ id: ORDER_ID, ...overrides }),
    items,
    total_amount: String(items.reduce((sum, row) => sum + Number(row.total), 0)),
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ json: createMockListResponse([part]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/parts`), (route) =>
    route.fulfill({ json: createMockListResponse([part]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.fulfill({ json: order() })
      return
    }
    events?.push('PATCH')
    if (invoicedMeanwhile) {
      await route.fulfill({ status: 409, json: { code: 'SALES_ORDER_INVOICED_MEANWHILE' } })
      return
    }
    if (typeof failPatch === 'function' ? failPatch() : failPatch) {
      await route.fulfill({ status: 500, json: { message: 'boom' } })
      return
    }
    const body = route.request().postDataJSON() as Patch
    patches.push(body)
    items = body.items.map((row, index) =>
      line(String(row.id ?? `new-${index}`), String(row.description), Number(row.quantity), Number(row.unit_price)),
    )
    await route.fulfill({ json: order() })
  })
}

const isPatch = (res: { request: () => { method: () => string } }) => res.request().method() === 'PATCH'

test.describe('Sales order detail editor (AUT-1620)', () => {
  test.use({ viewport: PHONE })

  test('WHEN no old battery comes back THEN the deposit line stands below the part (AUT-4908)', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const errors = collectErrors(page)
    const battery = { ...line('line-1', 'Starterbatterie 70 Ah', 2, 100), tax_rate: '19', starter_battery: true }
    const deposit = { ...line('dep-1', 'Batteriepfand', 2, 6.3), tax_rate: '19', linked_line_id: 'line-1', line_kind: 'BATTERY_DEPOSIT' }
    await mockOrder(page, { overrides: { status: 'DRAFT', core_line_country: 'DE' }, lines: [battery] })
    let items: Array<Record<string, unknown>> = [battery]
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Patch
        patches.push(body)
        items = [{ ...battery, returned_core_quantity: '0' }, deposit]
      }
      await route.fulfill({
        json: { ...createMockSalesOrder({ id: ORDER_ID, status: 'DRAFT' }), core_line_country: 'DE', items },
      })
    })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    const question = page.getByRole('group', { name: deSales.orders.coreLines.batteryQuestion })
    await expect(question).toBeVisible()
    const no = question.locator('label', { hasText: deSales.orders.coreLines.no })
    await expect.poll(heightOf(no)).toBeGreaterThanOrEqual(44)
    await no.click()

    const linked = page.getByTestId('sales-order-linked-line')
    await expect(linked).toContainText('Batteriepfand')
    expect(patches[0].items).toEqual([expect.objectContaining({ id: 'line-1', returned_core_quantity: 0 })])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
    await linked.scrollIntoViewIfNeeded()
    await testInfo.attach('sales-order-battery-deposit-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('draft without invoice: add a line, change the quantity, reload keeps it', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const errors = collectErrors(page)
    await mockOrder(page, { overrides: { status: 'DRAFT' }, lines: [line('line-1', 'Bremsscheibe', 1, 80)], patches })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await expect(page.getByRole('heading', { name: deSales.orders.create.lineItems })).toBeVisible()
    const price = page.locator('input[inputmode="decimal"]').nth(1)
    await expect(price).toHaveValue('80,00')
    await expect.poll(async () => (await price.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(80)

    const added = page.waitForResponse(isPatch)
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OIL-2/ }).click()
    await added
    expect(patches[0].items).toHaveLength(2)
    expect(patches[0].items[0]).toMatchObject({ id: 'line-1', quantity: 1 })

    await page.locator('input[inputmode="decimal"]').first().fill('3')
    // The next save to answer may still carry the state before this change.
    await expect.poll(() => patches.at(-1)?.items[0]).toMatchObject({ id: 'line-1', quantity: 3 })
    await expect(page.locator('span', { hasText: deCommon.documentSave.saved })).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-detail-line-added-qty-changed-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.reload()
    await expect(page.locator('input[inputmode="decimal"]').first()).toHaveValue('3')
    await expect(page.locator('textarea[id$="-description"]')).toHaveCount(2)
    expect(errors).toEqual([])
  })

  test('AUT-3376: WHEN the customer of a draft is changed THEN the vehicle is empty and the lines stay', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const next = { id: 'cust-next', type: 'PRIVATE', first_name: 'Berta', last_name: 'Huber', vehicles: [{ id: 'veh-next', make: 'VW', model: 'Polo', plate: 'W-222BB' }] }
    const patches: unknown[] = []
    let order: Record<string, unknown> = {
      ...createMockSalesOrder({ id: ORDER_ID }),
      items: [line('line-1', 'Bremsscheibe', 1, 80)],
    }
    await mockOrder(page, { lines: [] })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as { customer_id?: string; vehicle_id?: string }
        patches.push(body)
        order = body.customer_id
          ? { ...order, customer: next, vehicle: null }
          : { ...order, vehicle: next.vehicles[0] }
      }
      await route.fulfill({ json: order })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([next]) }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${next.id}`), (route) => route.fulfill({ json: next }))

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await new RecordPagePOM(page).showAllFacts()
    const change = page.getByRole('button', { name: deSales.orders.detail.partiesChange })
    await expect.poll(heightOf(change)).toBeGreaterThanOrEqual(44)
    await change.click()
    await page.getByRole('combobox', { name: new RegExp(deSales.orders.detail.customer) }).click()
    await page.getByRole('option', { name: /Berta Huber/ }).click()

    const vehicle = page.getByRole('combobox', { name: deSales.orders.create.vehicleLabel })
    await expect(vehicle).toHaveText(deSales.orders.create.vehicleNone)
    await expect(page.getByText('Berta Huber').first()).toBeVisible()
    await expect(page.locator('textarea[id$="-description"]')).toHaveValue('Bremsscheibe')
    expect(patches).toEqual([{ customer_id: next.id }])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-customer-changed-de-375', {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    })

    await vehicle.click()
    await page.getByRole('option', { name: /W-222BB/ }).click()
    await expect(vehicle).toContainText('W-222BB')
    expect(patches.at(-1)).toEqual({ vehicle_id: 'veh-next' })
    expect(errors).toEqual([])
  })

  test('AUT-3384: WHEN a removed line is undone after the autosave THEN reload shows it again in its old place', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const errors = collectErrors(page)
    const lines = [line('line-1', 'Bremsscheibe', 3, 80), line('line-2', 'Wischer', 1, 12)]
    await mockOrder(page, { overrides: { status: 'CONFIRMED' }, lines, patches })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await removeLine(page, 'Bremsscheibe')
    await expect.poll(() => patches.at(-1)?.items.map((row) => row.description)).toEqual(['Wischer'])

    const undo = page.getByRole('button', { name: deSales.orders.detail.undoRemove })
    await expect.poll(heightOf(undo)).toBeGreaterThanOrEqual(44)
    await expect(page.getByText(deSales.orders.detail.lineRemoved)).toBeVisible()
    await testInfo.attach('sales-order-line-removed-undo-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    await undo.click()

    await expect.poll(() => patches.at(-1)?.items).toMatchObject([
      { description: 'Bremsscheibe', quantity: 3, unit_price: 80 },
      { id: 'line-2', description: 'Wischer' },
    ])
    await expect(page.locator('span', { hasText: deCommon.documentSave.saved })).toBeVisible()
    await page.reload()
    await expect(page.locator('textarea[id$="-description"]')).toHaveCount(2)
    await expect(page.locator('#line-0-description')).toHaveValue('Bremsscheibe')
    await expect(page.locator('#line-0-quantity')).toHaveValue('3')
    await expect(page.locator('#line-0-price')).toHaveValue('80,00')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
    await testInfo.attach('sales-order-line-restored-after-reload-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('AUT-3338: WHEN 1.500 € are asked on a draft order THEN the down payment invoice is listed as open', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const asked: unknown[] = []
    const payment = {
      id: 'dp-1',
      invoiceId: 'invoice-dp-1',
      number: 'RE-2026-0042',
      date: '2026-01-05',
      net: '1250.00',
      tax: '250.00',
      gross: '1500.00',
      received: '0.00',
      paid: '0.00',
      status: 'OPEN',
      deductedOnNumber: null,
    }
    await mockOrder(page, { overrides: { status: 'DRAFT' }, lines: [line('line-1', 'Tauschmotor', 1, 3333.33)] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/down-payments'), async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fulfill({ json: { items: asked.length ? [payment] : [] } })
        return
      }
      asked.push(route.request().postDataJSON())
      await route.fulfill({ status: 201, json: payment })
    })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    const card = page.getByTestId('down-payments')
    await card.getByRole('button', { name: deSales.downPayments.request }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(deSales.downPayments.amount).fill('1500')
    await expect(dialog.getByRole('button', { name: deSales.downPayments.create })).toBeEnabled()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('down-payment-dialog-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: deSales.downPayments.create }).click()
    await expect(card.getByRole('link', { name: payment.number })).toBeVisible()
    await expect(card).toContainText(deSales.downPayments.openHint)
    expect(asked).toEqual([{ salesOrderId: ORDER_ID, amount: 1500 }])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
    await testInfo.attach('down-payment-card-open-de-375', {
      body: await card.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-3338: WHEN the down payment is paid and the order finalized THEN the final invoice shows the deduction and the rest', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const downPayment = {
      id: 'dp-1',
      invoiceId: 'invoice-dp-1',
      number: 'RE-2026-0042',
      date: '2026-01-05',
      net: '1250.00',
      tax: '250.00',
      gross: '1500.00',
      received: '0.00',
      paid: '0.00',
      status: 'OPEN',
      deductedOnNumber: null,
    }
    const customer = { id: 'cust-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', block_level: 'NONE' }
    const invoiceBase = {
      customer_id: customer.id,
      customer,
      sales_order_id: ORDER_ID,
      date: '2026-01-05T00:00:00.000Z',
      due_date: '2026-01-05T00:00:00.000Z',
      tax_mode: 'STANDARD',
    }
    const item = (id: string, description: string, price: string) => ({
      id,
      description,
      quantity: '1',
      unit_price: price,
      tax_rate: '20',
      line_total: price,
      net_amount: price,
    })
    const goods = item('line-1', 'Tauschmotor', '3333.33')
    const deduction = item('line-2', 'abzüglich Anzahlungsrechnung RE-2026-0042', '-1250.00')
    const draft = {
      ...invoiceBase,
      id: 'invoice-final',
      status: 'DRAFT',
      total_net: '3333.33',
      total_tax: '666.67',
      total_gross: '4000.00',
      items: [goods],
    }
    const finalInvoice = {
      ...draft,
      status: 'FINALIZED',
      invoice_number: 'RE-2026-0043',
      total_net: '2083.33',
      total_tax: '416.67',
      total_gross: '2500.00',
      items: [goods, deduction],
      tax_breakdown: [{ rate: '20.00', net: '2083.33', tax: '416.67', gross: '2500.00' }],
    }
    let finalized = false
    await mockOrder(page, { overrides: { status: 'DRAFT' }, lines: [line('line-1', 'Tauschmotor', 1, 3333.33)] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/down-payments'), (route) => route.fulfill({ json: { items: [downPayment] } }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${downPayment.invoiceId}`), (route) =>
      route.fulfill({
        json: {
          ...invoiceBase,
          id: downPayment.invoiceId,
          status: downPayment.status === 'PAID' ? 'PAID' : 'FINALIZED',
          invoice_number: downPayment.number,
          total_net: '1250.00',
          total_tax: '250.00',
          total_gross: '1500.00',
          items: [item('dp-line', 'Anzahlung', '1250.00')],
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${downPayment.invoiceId}/settlement`), (route) => {
      const posting = route.request().method() === 'POST'
      if (posting) downPayment.status = 'PAID'
      const paid = downPayment.status === 'PAID'
      return route.fulfill({
        status: posting ? 201 : 200,
        json: {
          invoiceId: downPayment.invoiceId,
          invoiceStatus: paid ? 'PAID' : 'FINALIZED',
          rksvMode: 'REQUIRED_ACP_RKSV',
          outstanding: paid ? '0.00' : '1500.00',
          payment: paid
            ? { id: 'pay-1', idempotencyKey: 'k', status: 'SETTLED', method: 'CASH', amount: '1500.00', currency: 'EUR', externalReceiptNumber: null, externalReceiptDate: null, fiscalReceipts: [] }
            : null,
        },
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${downPayment.invoiceId}/credit-notes`), (route) =>
      route.fulfill({
        json: { originalInvoiceId: downPayment.invoiceId, coverageStatus: 'NONE', creditedGross: '0.00', remainingGross: '1500.00', creditNotes: [] },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${draft.id}`), (route) =>
      route.fulfill({ json: finalized ? finalInvoice : draft }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${draft.id}/finalize`), (route) => {
      finalized = true
      return route.fulfill({ json: finalInvoice })
    })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await page.getByTestId('down-payments').getByRole('link', { name: downPayment.number }).click()
    await new InvoicePaymentPOM(page).record.click()
    await expect(page.getByText('Bezahlt', { exact: true }).first()).toBeVisible()

    await page.goto(`/sales/invoices/${draft.id}/edit`)
    await expect(page.getByTestId('down-payments')).toContainText(deSales.downPayments.status.PAID)
    await page.getByRole('button', { name: deSales.invoices.draft.finalize }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: deSales.invoiceEditor.finalizeDialog.confirm }).click()

    await expect(page.getByRole('heading', { level: 1, name: finalInvoice.invoice_number })).toBeVisible()
    await expect(page.getByText(deduction.description).filter({ visible: true })).toBeVisible()
    for (const amount of ['€ 2.083,33', '€ 416,67', '€ 2.500,00']) {
      await expect(page.getByText(amount).filter({ visible: true }).first()).toBeVisible()
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
    await testInfo.attach('down-payment-final-invoice-rest-de-375', {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    })
  })

  test('AUT-1636: stored part line shows the name only in the description and the part number once', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const stored = { ...line('line-1', 'Motoroil', 1, 25), catalog_item_id: 'part-1', catalog_item: { sku: 'OIL-2' } }
    await mockOrder(page, { overrides: { status: 'DRAFT' }, lines: [stored] })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await expect(page.locator('#line-0-description')).toHaveValue('Motoroil')
    await expect(page.getByTestId('sales-order-line-sku-0')).toHaveText('OIL-2')
    await expect(page.getByText('OIL-2', { exact: true })).toHaveCount(1)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
    await testInfo.attach('sales-order-detail-editor-sku-once-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('AUT-4593: removing a line that is on order asks what should happen to the part', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const wishes: unknown[] = []
    const errors = collectErrors(page)
    await mockOrder(page, {
      overrides: { status: 'DRAFT' },
      lines: [line('line-1', 'Bremsscheibe', 1, 80), line('line-2', 'Bremsbelag', 2, 30)],
      patches,
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations/on-order'), (route) =>
      route.fulfill({
        json: [
          {
            purchaseOrderItemId: 'po-item-1',
            workshopLineItemId: null,
            salesOrderItemId: 'line-2',
            partName: 'Bremsbelag',
            sku: 'BB-1',
            vendorName: 'Teile Nord',
            state: 'ORDERED',
            expectedDate: null,
            quantity: '2',
            unit: 'pcs',
          },
        ],
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations/wish'), async (route) => {
      wishes.push(route.request().postDataJSON())
      await route.fulfill({ status: 204 })
    })

    const onOrder = page.waitForResponse((res) => res.url().includes('/api/part-cancellations/on-order'))
    await page.goto(`/sales-orders/${ORDER_ID}`)
    await onOrder
    await expect(page.locator('textarea[id$="-description"]')).toHaveCount(2)

    await removeLine(page, 'Bremsbelag')
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Teile Nord')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('part-on-order-remove-line-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })

    const removed = page.waitForResponse(isPatch)
    await dialog.getByRole('button', { name: deFinance.partCancellation.removeLine }).click()
    await removed
    expect(patches[0].items).toHaveLength(1)
    await expect.poll(() => wishes).toEqual([{ purchaseOrderItemIds: ['po-item-1'], wish: 'CANCEL' }])
    expect(errors).toEqual([])
  })

  test('draft without invoice: remove a line and change the price, reload keeps it', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const errors = collectErrors(page)
    await mockOrder(page, {
      overrides: { status: 'DRAFT' },
      lines: [line('line-1', 'Bremsscheibe', 1, 80), line('line-2', 'Bremsbelag', 2, 30)],
      patches,
    })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await expect(page.locator('textarea[id$="-description"]')).toHaveCount(2)

    const priced = page.waitForResponse(isPatch)
    await page.locator('input[inputmode="decimal"]').nth(1).fill('95')
    await priced
    expect(patches[0].items[0]).toMatchObject({ id: 'line-1', unit_price: 95 })

    const removed = page.waitForResponse(isPatch)
    await removeLine(page, 'Bremsbelag')
    await removed
    expect(patches[1].items).toHaveLength(1)
    expect(patches[1].items[0]).toMatchObject({ id: 'line-1', unit_price: 95 })
    await expect(page.locator('span', { hasText: deCommon.documentSave.saved })).toBeVisible()
    await testInfo.attach('sales-order-detail-line-removed-price-changed-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.reload()
    await expect(page.locator('textarea[id$="-description"]')).toHaveCount(1)
    await expect(page.locator('input[inputmode="decimal"]').nth(1)).toHaveValue('95,00')
    await expect(page.locator('textarea[id$="-description"]', { hasText: 'Bremsbelag' })).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('creating the invoice right after an edit saves the edit first', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const events: string[] = []
    await mockOrder(page, {
      overrides: { status: 'DRAFT' },
      lines: [line('line-1', 'Bremsscheibe', 1, 80)],
      patches,
      events,
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/create-invoice`), async (route) => {
      events.push('INVOICE')
      await route.fulfill({ status: 201, json: { id: 'inv-new', invoice_number: null } })
    })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await page.locator('input[inputmode="decimal"]').first().fill('5')
    await new RecordPagePOM(page).run('salesOrder.createInvoice')
    await testInfo.attach('sales-order-detail-invoice-confirm-after-edit-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('alertdialog').getByRole('button', { name: deSales.orders.detail.createInvoice }).click()

    await expect.poll(() => events).toEqual(['PATCH', 'INVOICE'])
    expect(patches[0].items[0]).toMatchObject({ id: 'line-1', quantity: 5 })
  })

  test('creating the invoice from Cmd+K right after an edit saves the edit first', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const events: string[] = []
    await mockOrder(page, {
      overrides: { status: 'DRAFT' },
      lines: [line('line-1', 'Bremsscheibe', 1, 80)],
      patches,
      events,
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/create-invoice`), async (route) => {
      events.push('INVOICE')
      await route.fulfill({ status: 201, json: { id: 'inv-new', invoice_number: null } })
    })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await page.locator('input[inputmode="decimal"]').first().fill('4')
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('option').and(page.locator('[data-action-id="salesOrder.createInvoice"]')).click()
    await expect(page.getByRole('alertdialog')).toContainText(deSales.orders.detail.createInvoiceDraftConfirm)
    await testInfo.attach('sales-order-detail-palette-invoice-confirm-after-edit-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('alertdialog').getByRole('button', { name: deSales.orders.detail.createInvoice }).click()

    await expect.poll(() => events).toEqual(['PATCH', 'INVOICE'])
    expect(patches[0].items[0]).toMatchObject({ id: 'line-1', quantity: 4 })
  })

  test('leaving the page right after an edit still saves it', async ({ page }) => {
    const patches: Patch[] = []
    await mockOrder(page, { overrides: { status: 'DRAFT' }, lines: [line('line-1', 'Bremsscheibe', 1, 80)], patches })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) =>
      route.fulfill({ json: createMockListResponse([]) }),
    )

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await page.locator('input[inputmode="decimal"]').first().fill('6')
    await page.getByRole('link', { name: deSales.orders.detail.backAria }).click()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0].items[0]).toMatchObject({ id: 'line-1', quantity: 6 })
  })

  test('order with an invoice is read-only and says why', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    await mockOrder(page, {
      overrides: { status: 'CONFIRMED', invoice: { id: 'inv-1', invoice_number: 'R-2026-1' } },
      lines: [line('line-1', 'Bremsscheibe', 1, 80)],
      patches,
    })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await expect(page.getByTestId('sales-order-locked-notice')).toContainText(deSales.orders.detail.lockedTitle)
    await expect(page.locator('input[inputmode="decimal"]')).toHaveCount(0)
    await expect(page.getByText('Bremsscheibe')).toBeVisible()
    await page.getByRole('button', { name: deSales.orders.detail.lockedAria }).click()
    await expect(page.getByText(deSales.orders.detail.lockedHint).last()).toBeVisible()
    expect(patches).toHaveLength(0)
    await testInfo.attach('sales-order-detail-invoiced-readonly-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('draft without lines shows the empty state and a failed save shows the error', async ({ page }, testInfo) => {
    await mockOrder(page, { lines: [], failPatch: true })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    const empty = page.getByText(deSales.orders.create.noItemsAddItem)
    await expect(empty).toBeVisible()
    await empty.scrollIntoViewIfNeeded()
    await testInfo.attach('sales-order-detail-empty-lines-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OIL-2/ }).click()
    await expect(page.locator('span', { hasText: deCommon.documentSave.error })).toBeVisible({ timeout: 15_000 })
    await testInfo.attach('sales-order-detail-save-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('a change that comes too late says that an invoice was just created (AUT-3357)', async ({ page }, testInfo) => {
    await mockOrder(page, {
      overrides: { status: 'CONFIRMED' },
      lines: [line('line-1', 'Bremsscheibe', 1, 100)],
      invoicedMeanwhile: true,
    })

    await page.goto(`/sales-orders/${ORDER_ID}`)
    await page.locator('input[inputmode="decimal"]').nth(1).fill('500')

    await expect(page.getByText(deErrors.codes.SALES_ORDER_INVOICED_MEANWHILE)).toBeVisible({ timeout: 15_000 })
    await testInfo.attach('sales-order-invoiced-meanwhile-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })
})

const leave = deSales.orders.detail.leave
const stayLabel = deSales.orders.detail.leave.stay
const discardLabel = deSales.orders.detail.leave.discard
const quantityMissing = leave.line.replace('{{line}}', '2').replace('{{reason}}', leave.quantityMissing)

/** Order list and detail with two lines; the order is opened from the list so that browser back has a target. */
async function openOrderFromList(page: Page, options: { patches: Patch[]; failPatch?: () => boolean }) {
  const lines = [line('line-1', 'Bremsscheibe', 1, 80), line('line-2', 'Bremsbelag', 2, 30)]
  await mockOrder(page, { overrides: { status: 'DRAFT' }, lines, ...options })
  const listed = createMockSalesOrder({ id: ORDER_ID, status: 'DRAFT' })
  await mockCursorList(page, { path: '/api/sales-orders', rows: [listed] })
  await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')
  await page.getByRole('button', { name: new RegExp(listed.order_number) }).click()
  await expect(page.locator('textarea[id$="-description"]')).toHaveCount(2)
}

const clickMenuCustomers = async (page: Page) => {
  await page.getByRole('navigation', { name: deNav.phoneNav.aria }).getByRole('button', { name: deNav.phoneNav.more }).click()
  await page.getByRole('link', { name: deNav.modules.customers }).first().click()
}

/** A changed price on line 1 and an emptied quantity on line 2: nothing can be saved. */
async function makeUnsaveable(page: Page) {
  await page.locator('#line-1-quantity').fill('')
  await page.locator('#line-0-price').fill('99')
}

test.describe('Leaving a sales order with unsaved changes (AUT-3358)', () => {
  test.use({ viewport: PHONE })

  test('menu click with an invalid quantity asks, stay jumps to the field', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const errors = collectErrors(page)
    await openOrderFromList(page, { patches })
    await makeUnsaveable(page)

    await clickMenuCustomers(page)
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(leave.title)
    await expect(dialog).toContainText(quantityMissing)
    for (const name of [stayLabel, discardLabel]) {
      await expect.poll(heightOf(dialog.getByRole('button', { name }))).toBeGreaterThanOrEqual(44)
    }
    await testInfo.attach('sales-order-detail-leave-invalid-menu-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: stayLabel }).click()
    const quantity = page.locator('#line-1-quantity')
    await expect(quantity).toBeFocused()
    await expect(quantity).toHaveValue('')
    // Focused is not visible: the field must sit above the bottom navigation that covers the viewport edge.
    await expect(async () => {
      const { field, nav } = await settledBoxes(page, { field: quantity, nav: page.getByRole('navigation', { name: deNav.phoneNav.aria }) })
      expect(field.y).toBeGreaterThanOrEqual(0)
      expect(field.y + field.height).toBeLessThanOrEqual(nav.y)
    }).toPass({ timeout: 10_000 })
    await expect(page.locator('#line-0-price')).toHaveValue('99,00')
    await expect(page).toHaveURL(new RegExp(`/sales-orders/${ORDER_ID}$`))
    expect(patches).toHaveLength(0)
    await testInfo.attach('sales-order-detail-leave-stay-focus-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('back arrow asks, discard leaves without saving', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const errors = collectErrors(page)
    await openOrderFromList(page, { patches })
    await makeUnsaveable(page)

    await page.getByRole('link', { name: deSales.orders.detail.backAria }).click()
    await expect(page.getByRole('alertdialog')).toContainText(quantityMissing)
    await testInfo.attach('sales-order-detail-leave-back-arrow-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: discardLabel }).click()
    await expect(page).toHaveURL(/\/sales-orders$/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(patches).toHaveLength(0)
    expect(errors).toEqual([])
  })

  test('browser back asks and goes back after discard', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const errors = collectErrors(page)
    await openOrderFromList(page, { patches })
    await makeUnsaveable(page)

    await page.goBack()
    await expect(page.getByRole('alertdialog')).toContainText(quantityMissing)
    await expect(page).toHaveURL(new RegExp(`/sales-orders/${ORDER_ID}$`))
    await testInfo.attach('sales-order-detail-leave-browser-back-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: discardLabel }).click()
    await expect(page).toHaveURL(/\/sales-orders$/)
    expect(patches).toHaveLength(0)
    expect(errors).toEqual([])
  })

  test('Cmd+K navigation asks', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const errors = collectErrors(page)
    await openOrderFromList(page, { patches })
    await makeUnsaveable(page)

    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('option', { name: new RegExp(deNav.modules.customers) }).first().click()
    await expect(page.getByRole('alertdialog')).toContainText(quantityMissing)
    await expect(page).toHaveURL(new RegExp(`/sales-orders/${ORDER_ID}$`))
    await testInfo.attach('sales-order-detail-leave-palette-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('no question without a change, or when the pending change can be saved', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    const errors = collectErrors(page)
    await openOrderFromList(page, { patches })

    await page.getByRole('link', { name: deSales.orders.detail.backAria }).click()
    await expect(page).toHaveURL(/\/sales-orders$/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(patches).toHaveLength(0)

    await page.goBack()
    await page.locator('#line-0-price').fill('99')
    await page.goBack()
    await expect(page).toHaveURL(/\/sales-orders$/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(patches).toHaveLength(1)
    expect(patches[0].items[0]).toMatchObject({ id: 'line-1', unit_price: 99 })
    await testInfo.attach('sales-order-detail-leave-no-question-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('server error: menu click asks, the input stays and saves again', async ({ page }, testInfo) => {
    const patches: Patch[] = []
    let failing = true
    await openOrderFromList(page, { patches, failPatch: () => failing })
    await page.locator('#line-0-price').fill('99')

    await clickMenuCustomers(page)
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(leave.saveFailed)
    await testInfo.attach('sales-order-detail-leave-save-failed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: stayLabel }).click()
    await expect(page.locator('#line-0-price')).toHaveValue('99,00')
    const retry = page.getByRole('button', { name: deSales.orders.detail.retrySave })
    await expect(retry).toBeVisible()
    await expect.poll(heightOf(retry)).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-detail-save-retry-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    failing = false
    await retry.click()
    await expect(page.locator('span', { hasText: deCommon.documentSave.saved })).toBeVisible()
    await expect(retry).toHaveCount(0)
    expect(patches[patches.length - 1].items[0]).toMatchObject({ id: 'line-1', unit_price: 99 })
    await testInfo.attach('sales-order-detail-save-retried-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await clickMenuCustomers(page)
    await expect(page).toHaveURL(/\/customers$/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })
})
