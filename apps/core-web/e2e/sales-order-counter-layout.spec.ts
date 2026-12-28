import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockSalesOrder, createMockVehicle } from './utils/mock-factories'
import { mockPartPrices } from './utils/mock-part-prices'
import { expectNoPageScroll } from './utils/phone-layout'
import { openLineMenu, openOrderMenu } from './utils/sales-order-more-menu'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { settledBoxes } from './utils/settled-boxes'
import { trackErrors } from './utils/track-errors'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-4741: the sales order at the counter: amounts and one main action stay in view, one statement per part, one line of notices. */

const ORDER_ID = 'so-counter'
const detail = deSales.orders.detail
const DESK = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

const line = (index: number, extra: object = {}) => ({
  id: `n${index}`,
  catalog_item_id: `part-${index}`,
  catalog_item: { sku: `OF-${1000 + index}-MAH`, unit: 'pcs' },
  description: `Ölfilter Modell ${index + 1}`,
  quantity: '2',
  picked_quantity: '0',
  tax_rate: '20',
  unit_price: '50',
  total: '100',
  ...extra,
})
const orderOf = (count: number, extra: object = {}) => ({
  ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-0930', status: 'CONFIRMED', total_amount: String(count * 100) }),
  site_id: 'site-1',
  vehicle: { ...createMockVehicle(), vin: 'WVWZZZ1JZXW000001' },
  notes: 'Abholung Freitag',
  items: Array.from({ length: count }, (_, index) => line(index)),
  ...extra,
})
type Order = ReturnType<typeof orderOf>

type Situation = {
  viewport?: { width: number; height: number }
  /** Free stock per part; 12 unless given. */
  stock?: Record<string, string>
  /** State of a line at the counter, by line id. */
  counter?: Record<string, object>
  supply?: unknown[]
  /** Lines that a supplier order can take up. */
  demand?: string[]
  downPayments?: unknown[]
}

async function openOrder(page: Page, order: Order, { viewport = DESK, stock = {}, counter = {}, supply = [], demand = [], downPayments = [] }: Situation = {}) {
  await page.setViewportSize(viewport)
  await mockScopeContextHandshake(page)
  await mockPartPrices(page)
  const answers: Array<[string, unknown]> = [
    ['/api/me/sites', []],
    ['/api/inventory/stock-at-site', order.items.map(({ catalog_item_id: id }) => ({ catalog_item_id: id, quantity_available: stock[id] ?? '12' }))],
    [`/api/sales-orders/${ORDER_ID}`, order],
    [`/api/sales-orders/${ORDER_ID}/part-supply`, { lines: supply }],
    [`/api/customers/${order.customer.id}`, { ...order.customer, vehicles: [order.vehicle].filter(Boolean) }],
    ['/api/down-payments', { items: downPayments }],
    [
      '/api/counter-parts/demand',
      demand.map((salesOrderItemId) => ({
        salesOrderItemId, salesOrderId: ORDER_ID, orderNumber: order.order_number, customerName: 'John Doe', catalogItemId: 'part-0', sku: 'OF-1000-MAH',
        name: 'Ölfilter Modell 1', unit: 'pcs', brandId: null, shortageQuantity: '2', suggestedUnitCost: null,
      })),
    ],
    [
      `/api/counter-parts/orders/${ORDER_ID}`,
      {
        lines: Object.entries(counter).map(([salesOrderItemId, state]) => ({
          salesOrderItemId, description: '', state: null, quantity: '2', readyQuantity: '0', missingQuantity: '0', onOrderQuantity: '0',
          preparedOrderId: null, storagePlace: null, ...state,
        })),
        cancellations: [], everythingThere: false, canEmail: false, phone: null, emailSentAt: null, emailFailed: false,
      },
    ],
  ]
  for (const [path, json] of answers) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => (route.request().method() === 'GET' ? route.fulfill({ json }) : route.fallback()))
  }
  await new AutoCorePage(page, order.order_number).navigate(`/sales-orders/${ORDER_ID}`)
  await expect(page.getByTestId('document-totals')).toBeVisible()
}

/** Attaches a picture; with `SHOT_DIR` it is written there too, for the pull request. */
async function shot(page: Page, testInfo: TestInfo, name: string) {
  await page.mouse.move(0, 0)
  const body = await page.screenshot({ animations: 'disabled' })
  await testInfo.attach(name, { body, contentType: 'image/png' })
  const dir = process.env.SHOT_DIR
  if (!dir) return
  await mkdir(dir, { recursive: true })
  await page.screenshot({ animations: 'disabled', path: join(dir, `${name}.png`) })
}

const bar = (page: Page) => page.getByTestId('document-totals')
const reason = (page: Page) => page.locator('#sales-order-main-action-reason')
/** Filled buttons of the whole page. */
const filled = (page: Page) => page.locator('main').locator('button.bg-primary, a.bg-primary')
const stateOf = (page: Page, id: string) => page.getByTestId(`sales-order-line-state-${id}`)

for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) {
  test(`WHEN an order has 20 lines at ${width}px THEN amount and main action stay in view at both ends of the page`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openOrder(page, orderOf(20), { viewport: { width, height } })
    await expect(page.locator('#line-19-price')).toHaveValue('50,00')
    const create = page.getByRole('button', { name: detail.createInvoice })
    for (const end of ['top', 'bottom']) {
      await page.evaluate((to) => window.scrollTo(0, to === 'top' ? 0 : document.documentElement.scrollHeight), end)
      await expect(page.getByTestId('order-total-gross')).toBeInViewport({ ratio: 1 })
      await expect(page.getByTestId('order-total-gross')).toContainText('2.400,00')
      await expect(create).toBeInViewport({ ratio: 1 })
    }
    await expect(create).toBeEnabled()
    await expect(filled(page)).toHaveCount(1)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await shot(page, testInfo, `sales-order-20-lines-${width}`)
  })
}

test('WHEN a line is reached with the keyboard THEN it does not hide behind the bar or the entry row', async ({ page }, testInfo) => {
  await openOrder(page, orderOf(20))
  for (const index of [10, 15, 19]) {
    const field = page.locator(`#line-${index}-price`)
    await field.focus()
    await expect(async () => {
      const boxes = await settledBoxes(page, { field, entry: page.getByRole('button', { name: deSales.orders.create.addLine }) })
      expect(boxes.field.y + boxes.field.height).toBeLessThanOrEqual(boxes.entry.y + 1)
    }).toPass({ timeout: 10_000 })
  }
  await shot(page, testInfo, 'sales-order-keyboard-line-1440')
})

// Customer, vehicle with its VIN and the payer's address need a second row.
for (const { name, stock, demand, top, action, extra } of [
  { name: 'without a notice', stock: {}, demand: [], top: 300, action: detail.createInvoice, extra: { vehicle: null } },
  { name: 'with a notice', stock: { 'part-0': '0' }, demand: ['n0'], top: 350, action: deSales.counterParts.order, extra: { vehicle: null } },
  { name: 'with a VIN', stock: {}, demand: [], top: 320, action: detail.createInvoice, extra: {} },
]) {
  test(`WHEN an order ${name} opens at 1440x900 THEN its first line starts at ${top}px at the latest`, async ({ page }, testInfo) => {
    await openOrder(page, orderOf(5, extra), { stock, demand })
    await expect(page.getByTestId('document-notices')).toHaveCount(name === 'with a notice' ? 1 : 0)
    await expect.poll(async () => (await page.locator('#line-0-description').boundingBox())?.y ?? 9999).toBeLessThanOrEqual(top)
    await expect(filled(page)).toHaveText([action])
    await shot(page, testInfo, `sales-order-first-line-${top}-1440`)
  })
}

test('WHEN one line has another VAT rate THEN every line shows its rate and the bar one amount per rate', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openOrder(page, orderOf(3))
  const column = page.getByRole('columnheader', { name: deSales.orders.create.columns.tax, exact: true })
  await expect(page.getByRole('columnheader', { name: detail.columns.state, exact: true })).toBeVisible()
  await expect(column).toHaveCount(0)
  await expect(bar(page).getByTestId(/^order-total-tax-/)).toHaveCount(1)

  await (await openLineMenu(page, 'Ölfilter Modell 2')).getByRole('menuitemradio', { name: '10 %', exact: true }).click()
  await expect(column).toBeVisible()
  await expect(page.getByTestId('sales-order-tax-rate-0')).toHaveText('20 %')
  await expect(page.getByTestId('sales-order-tax-rate-1')).toHaveText('10 %')
  await expect(page.getByTestId('order-total-tax-20')).toContainText('40,00')
  await expect(page.getByTestId('order-total-tax-10')).toContainText('10,00')
  await expect(page.getByTestId('order-total-gross')).toContainText('350,00')
  await expectNoPageScroll(page)
  await shot(page, testInfo, 'sales-order-mixed-vat-1440')
  expect(problems).toEqual([])
})

test('WHEN the order has an invoice draft THEN the lines are read-only and the one filled button opens the draft', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openOrder(page, orderOf(3, { invoice: { id: 'inv-1', invoice_number: null, draft_number: 'RE-D-30', status: 'DRAFT' } }))
  await expect(page.getByTestId('sales-order-locked-notice')).toBeVisible()
  await expect(page.locator('#line-0-price')).toHaveCount(0)
  await expect(page.getByRole('button', { name: deSales.orders.create.addLine })).toHaveCount(0)
  await expect(filled(page)).toHaveText([detail.openInvoiceDraft])
  await expect(bar(page).getByRole('button', { name: detail.openInvoiceDraft })).toBeVisible()
  await expectNoPageScroll(page)
  expect(problems).toEqual([])
  await shot(page, testInfo, 'sales-order-invoice-draft-1440')
})

const onTheWay = {
  stock: { 'part-0': '0' },
  counter: { n0: { state: 'ORDERED', onOrderQuantity: '2', missingQuantity: '2' } },
  supply: [
    {
      lineId: 'n0',
      orders: [{ purchaseOrderId: 'po-1', orderNumber: 'PO-2026-0007', vendorName: 'Teile Nord', expectedDate: '2099-01-02', overdue: false }],
      transfers: [],
    },
  ],
}

test('WHEN a missing part is on the way THEN line and bar name the day, nothing is missing and only the rest can be billed', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openOrder(page, orderOf(2), onTheWay)
  await expect(stateOf(page, 'n0')).toHaveText('Bestellt, Fr., 02.01.')
  await expect(stateOf(page, 'n0')).toHaveClass(/text-info/)
  await expect(stateOf(page, 'n1')).toHaveText(detail.lineState.waiting)
  await expect(page.getByTestId('document-notices')).toHaveCount(0)
  await expect(reason(page)).toHaveText('Teile kommen Fr., 02.01.')
  await expect(filled(page)).toHaveCount(0)
  await expect(bar(page).getByRole('button', { name: detail.partial.action })).toBeVisible()
  // Billing everything stays possible, away from the counter's next step.
  await expect((await openOrderMenu(page)).getByRole('menuitem', { name: detail.createInvoice, exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(problems).toEqual([])
  await shot(page, testInfo, 'sales-order-on-the-way-1440')
})

test('WHEN the supplier order was prepared but not sent THEN line and bar say so and the button leads to it', async ({ page }, testInfo) => {
  await openOrder(page, orderOf(1), {
    stock: { 'part-0': '0' },
    counter: { n0: { state: 'PREPARED', onOrderQuantity: '2', missingQuantity: '2', preparedOrderId: 'po-draft' } },
  })
  await expect(stateOf(page, 'n0')).toHaveText(detail.lineState.prepared)
  await expect(reason(page)).toHaveText(detail.next.reason.notSent)
  await expect(filled(page)).toHaveText([detail.next.openSupplierOrder])
  await expect(filled(page)).toHaveAttribute('href', /\/po-draft$/)
  await shot(page, testInfo, 'sales-order-supplier-order-prepared-1440')
})

test('WHEN three parts are missing THEN one line names the first and "+2" opens the others', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openOrder(page, orderOf(4), { stock: { 'part-0': '0', 'part-1': '1', 'part-2': '0' } })
  const notices = page.getByTestId('document-notices')
  const missing = notices.getByTestId('sales-order-shortage')
  await expect(missing).toHaveCount(1)
  await expect(missing).toContainText('OF-1000-MAH')
  const more = notices.getByRole('button')
  await expect(more).toHaveText('+2')
  await shot(page, testInfo, 'sales-order-notices-1440')
  await more.click()
  await expect(missing).toHaveCount(3)
  await more.click()
  await expect(missing).toHaveCount(1)
  expect(problems).toEqual([])
})

const downPayment = (status: string, paid: string) => ({
  id: 'dp-1', invoiceId: 'inv-dp', number: 'RE-2026-0042', date: '2026-01-05', net: '100.00', tax: '20.00', gross: '120.00', received: paid, paid, status, deductedOnNumber: null,
})

test('WHEN a down payment is open THEN it is the main action, and once paid the bar shows what is left', async ({ page }, testInfo) => {
  await openOrder(page, orderOf(3), { downPayments: [downPayment('OPEN', '50.00')] })
  await expect(filled(page)).toHaveText([detail.next.openDownPayment])
  await expect(filled(page)).toHaveAttribute('href', /\/inv-dp$/)
  await expect(reason(page)).toHaveText(detail.next.reason.downPaymentOpen)
  await expect(page.getByTestId('order-total-down-payment')).toContainText('−€ 50,00')
  await expect(page.getByTestId('order-total-down-payment-open')).toContainText('70,00')
  await expect(page.getByTestId('order-total-due')).toContainText('310,00')

  await page.route(AutoCorePage.apiRouteMatcher('/api/down-payments'), (route) => route.fulfill({ json: { items: [downPayment('PAID', '120.00')] } }))
  await page.reload()
  await expect(page.getByTestId('order-total-down-payment')).toContainText('−€ 120,00')
  await expect(page.getByTestId('order-total-due')).toContainText('240,00')
  await expect(filled(page)).toHaveText([detail.createInvoice])
  await shot(page, testInfo, 'sales-order-down-payment-1440')
})

test('WHEN the parts status cannot be loaded THEN nothing is called missing and it can be loaded again', async ({ page }, testInfo) => {
  await openOrder(page, orderOf(2), { stock: { 'part-0': '0' } })
  await expect(page.getByTestId('sales-order-shortage')).toHaveCount(1)
  let answers = 0
  await page.route(AutoCorePage.apiRouteMatcher(`/api/counter-parts/orders/${ORDER_ID}`), (route) => {
    answers++
    return route.fulfill({ status: 500, json: { message: 'down' } })
  })
  await page.reload()
  const notice = page.getByTestId('sales-order-supply-unknown')
  await expect(notice).toContainText(detail.next.reason.supplyUnknown, { timeout: 15_000 })
  await expect(page.getByTestId('sales-order-shortage')).toHaveCount(0)
  await expect(stateOf(page, 'n0')).toHaveText('–')
  await expect(reason(page)).toHaveText(detail.next.reason.supplyUnknown)
  await expect(filled(page)).toHaveCount(0)
  await shot(page, testInfo, 'sales-order-supply-unknown-1440')
  const before = answers
  await notice.getByRole('button').click()
  await expect.poll(() => answers).toBeGreaterThan(before)
})

test('WHEN Ctrl+Enter is pressed in a line THEN the main action runs', async ({ page }, testInfo) => {
  await openOrder(page, orderOf(2))
  await expect(filled(page)).toBeEnabled()
  await page.locator('#line-0-quantity').focus()
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByRole('alertdialog')).toContainText(detail.createInvoiceTitle)
  await shot(page, testInfo, 'sales-order-ctrl-enter-1440')
})

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme })

    for (const viewport of [DESK, PHONE]) {
      test(`WHEN an order at the counter shows in ${colorScheme} at ${viewport.width}px THEN every part has one statement and one button is filled`, async ({ page }, testInfo) => {
        const problems = trackErrors(page)
        const order = orderOf(4)
        order.items[2] = line(2, { picked_quantity: '2' })
        order.items[3] = line(3, { picked_quantity: '1' })
        await openOrder(page, order, { viewport })
        if (colorScheme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/)
        else await expect(page.locator('html')).not.toHaveClass(/dark/)
        await expect(stateOf(page, 'n0')).toHaveText(detail.lineState.waiting)
        await expect(stateOf(page, 'n2')).toHaveText(detail.lineState.ready)
        await expect(stateOf(page, 'n3')).toHaveText('1 von 2 bereit')
        await expect(filled(page)).toHaveText([detail.createInvoice])
        await expect(page.locator('main [aria-invalid="true"]')).toHaveCount(0)
        await expectNoPageScroll(page)
        expect(problems).toEqual([])
        await shot(page, testInfo, `sales-order-counter-${colorScheme}-${viewport.width}`)
      })
    }
  })
}
