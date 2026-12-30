import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import {
  createMockCreditNote,
  createMockInventoryItem,
  createMockInvoiceCreditContext,
  createMockListResponse,
  createMockSalesOrder,
  createMockVehicle,
} from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { heightOf } from './utils/height-of'
import { settledBoxes } from './utils/settled-boxes'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import { mockPartPrices } from './utils/mock-part-prices'

test.beforeEach(({ page }) => mockPartPrices(page))

// AUT-3359: order lines ask for the site stock; an empty answer leaves the figures of the part search.
test.beforeEach(async ({ page }) => {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill({ json: [] }))
})

const VIEWPORTS = [
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
] as const

// Read-only lines (the order already has an invoice); the editable detail lines are covered in sales-order-detail-edit.spec.ts.
const order = {
  ...createMockSalesOrder({
    id: 'so-lines-1',
    order_number: 'SO-2026-0900',
    status: 'CONFIRMED',
    total_amount: '134.00',
    invoice: { id: 'inv-lines-1', invoice_number: null, status: 'DRAFT' },
  }),
  items: [
    { id: 'l1', description: 'Ölfilter Mahle Modell 7', quantity: '2', picked_quantity: '1', tax_rate: 20, unit_price: '67', total: '134', catalog_item: { sku: 'OF-1007-MAH' } },
  ],
}

async function mockShell(page: Page) {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
}

async function expectFieldsUsable(page: Page, ids: string[], minWidth: number) {
  for (const id of ids) {
    const field = page.locator(id)
    await expect.poll(async () => (await field.boundingBox())?.width ?? 0, `${id} width`).toBeGreaterThanOrEqual(minWidth)
    await expect.poll(heightOf(field), `${id} height`).toBeGreaterThanOrEqual(44)
  }
}

/** AUT-1634: order lines are cards on tablet and phone, with quantity and price fully usable. */
test.describe('Sales order lines layout (AUT-1634)', () => {
  for (const { width, height } of VIEWPORTS) {
    test(`WHEN a line is added at ${width}px THEN quantity and price are at least 80x44, show their value and nothing scrolls sideways`, async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await page.setViewportSize({ width, height })
      await mockShell(page)
      const part = createMockInventoryItem({ id: 'part-1', sku: 'OF-1007-MAH', name: 'Ölfilter Mahle Modell 7', price: 67 })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([part]) }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))

      await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
      await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
      await page.getByRole('option', { name: /OF-1007-MAH/ }).click()

      await expect(page.locator('#line-0-price')).toHaveValue('67,00')
      // AUT-1636: description is the name only; the part number shows once, on its own line.
      await expect(page.locator('#line-0-description')).toHaveValue('Ölfilter Mahle Modell 7')
      await expect(page.getByTestId('sales-order-line-sku-0')).toHaveText('OF-1007-MAH')
      await expect(page.getByText('OF-1007-MAH', { exact: true })).toHaveCount(1)
      await expectFieldsUsable(page, ['#line-0-description', '#line-0-quantity', '#line-0-price'], 80)
      if (width < 600) await expect(page.getByRole('columnheader', { name: deSales.orders.create.columns.price })).toBeHidden()
      const lineMenu = page.getByRole('button', { name: /Ölfilter Mahle Modell 7.*weitere Aktionen/ })
      await expect.poll(heightOf(lineMenu)).toBeGreaterThanOrEqual(width < 600 ? 44 : 32)
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`sales-order-create-line-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test(`WHEN the order detail opens at ${width}px THEN each line is a card without sideways scrolling`, async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await page.setViewportSize({ width, height })
      await mockShell(page)
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) => route.fulfill({ json: order }))

      await page.goto(`/sales-orders/${order.id}`)
      await expect(page.getByText('Ölfilter Mahle Modell 7')).toBeVisible()
      await expect(page.getByTestId('sales-order-line-state-l1')).toBeVisible()
      await expect(page.getByText('OF-1007-MAH')).toHaveCount(1)
      if (width < 600) await expect(page.getByRole('columnheader', { name: deSales.orders.detail.columns.price })).toBeHidden()
      await expect(page.getByRole('table', { name: deSales.orders.detail.tableAria })).toContainText('67,00')
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`sales-order-detail-lines-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('WHEN the new order has no lines at 390px THEN the empty hint shows and nothing overflows', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([]) }))
    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await expect(page.getByText(deSales.orders.create.noItemsAddItem)).toBeVisible()
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-create-empty-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the order detail opens on desktop THEN the lines stay a table with column headers', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) => route.fulfill({ json: order }))
    await page.goto(`/sales-orders/${order.id}`)
    for (const name of [deSales.orders.detail.columns.qty, deSales.orders.detail.columns.price, deSales.orders.detail.columns.total]) {
      await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible()
    }
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-detail-lines-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

/** AUT-3375: a stored, editable order is the same compact table as the new order, with the totals in view. */
const editableOrder = {
  ...createMockSalesOrder({ id: 'so-lines-2', order_number: 'SO-2026-0901', status: 'CONFIRMED', total_amount: '804.00' }),
  site_id: 'site-1',
  vehicle: { ...createMockVehicle(), vin: 'WVWZZZ1JZXW000001' },
  scanner_number: 'KA-2026-0901',
  scanner_barcode_svg: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"><rect width="200" height="40"/></svg>',
  notes: 'Abholung Freitag',
  items: Array.from({ length: 6 }, (_, index) => ({
    id: `e${index}`,
    catalog_item_id: `part-${index}`,
    catalog_item: { sku: `OF-100${index}-MAH` },
    description: `Ölfilter Mahle Modell ${index + 1}`,
    quantity: '2',
    picked_quantity: '0',
    tax_rate: '20',
    unit_price: '67',
    total: index === 0 ? '34' : '134',
    // A three-digit flat discount has to stay readable in the one-row table.
    ...(index === 0 ? { line_discount_type: 'FLAT_AMOUNT', line_discount_value: '100' } : {}),
  })),
}

async function openEditableOrder(page: Page, width: number, height: number, stored = editableOrder) {
  await page.setViewportSize({ width, height })
  await mockShell(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) =>
    route.fulfill({ json: editableOrder.items.map((item) => ({ catalog_item_id: item.catalog_item_id, quantity_available: '12' })) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${editableOrder.id}`), (route) =>
    route.fulfill({ json: stored }),
  )
  // The vehicle select of the editable order reads the customer's vehicles (AUT-3376).
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${editableOrder.customer.id}`), (route) =>
    route.fulfill({ json: { ...stored.customer, vehicles: [stored.vehicle] } }),
  )
  await new AutoCorePage(page, editableOrder.order_number).navigate(`/sales-orders/${editableOrder.id}`)
  await expect(page.locator('#line-5-price')).toHaveValue('67,00')
}

/** The totals stick to the end of the screen: a field in use ends above them. */
async function expectAboveTotals(page: Page, field: string) {
  await expect(async () => {
    const boxes = await settledBoxes(page, { field: page.locator(field), totals: page.getByTestId('document-totals') })
    expect(boxes.totals.y - boxes.field.y - boxes.field.height).toBeGreaterThanOrEqual(0)
  }).toPass({ timeout: 10_000 })
}

/** Space between the page header and the block below it. */
const gapBelowHeader = (page: Page) =>
  page.locator('header', { has: page.getByRole('heading', { level: 1 }) }).last().evaluate((header) => {
    let next = header.nextElementSibling
    while (next && next.getBoundingClientRect().height === 0) next = next.nextElementSibling
    return Math.round((next?.getBoundingClientRect().top ?? 0) - header.getBoundingClientRect().bottom)
  })

/** Pixels by which anything in the line below the title reaches past its padding. */
const partiesOverflow = (page: Page) =>
  page.getByRole('group', { name: deSales.orders.detail.partiesAria }).evaluate((bar) => {
    const inner = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight)
    return Math.round(Math.max(...[...bar.querySelectorAll('*')].map((child) => child.getBoundingClientRect().right)) - inner)
  })

/** Pixels by which anything in the open fields reaches past their padding. */
const cardOverflow = (page: Page, testId: string) =>
  page.getByTestId(testId).evaluate((content) => {
    const inner = content.getBoundingClientRect().right - parseFloat(getComputedStyle(content).paddingRight)
    return Math.round(Math.max(...[...content.querySelectorAll('*')].map((child) => child.getBoundingClientRect().right)) - inner)
  })

test.describe('Stored sales order as a compact table (AUT-3375)', () => {
  test('WHEN an order with a VIN opens at 1280x800 THEN customer, vehicle and payer stay inside their line', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openEditableOrder(page, 1280, 800)
    await expect(page.getByTestId('sales-order-vehicle')).toContainText('WVWZZZ1JZXW000001')
    await expect.poll(() => partiesOverflow(page)).toBeLessThanOrEqual(0)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-detail-vin-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the customer of a company order is changed at 1280px THEN the search stays inside its fields', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    const company = {
      ...editableOrder,
      customer: { ...editableOrder.customer, type: 'COMPANY', company_name: 'Autohaus Muster Fahrzeughandel und Werkstatt GmbH' },
    }
    await openEditableOrder(page, 1280, 800, company)
    const card = 'sales-order-parties-editor'
    await page.getByRole('button', { name: deSales.orders.detail.partiesChange }).click()
    await expect(page.getByRole('combobox', { name: new RegExp(deSales.orders.detail.customer) })).toContainText('Autohaus Muster')
    // Customer, vehicle and payer open together, across the whole page.
    await expect.poll(async () => (await page.getByTestId(card).boundingBox())?.width ?? 0).toBeGreaterThan(600)
    await expect.poll(() => cardOverflow(page, card)).toBeLessThanOrEqual(0)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-detail-change-customer-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN an order with six lines opens at 1440x900 THEN all lines and the gross total are visible without scrolling', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openEditableOrder(page, 1440, 900)
    await expect(page.getByRole('columnheader', { name: deSales.orders.create.columns.discount })).toBeVisible()
    await expect(page.locator('#line-5-description')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#line-5-discount')).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('order-total-gross')).toBeInViewport({ ratio: 1 })
    // The totals are sticky: the last line has to end above them, not merely inside the screen.
    await expectAboveTotals(page, '#line-5-discount')
    await expect(page.locator('#line-0-discount')).toHaveValue('100,00')
    await expect.poll(() => page.locator('#line-0-discount').evaluate((input) => input.scrollWidth - input.clientWidth)).toBeLessThanOrEqual(0)
    // Discount sits in the row of its line.
    await expect.poll(async () => {
      const [price, discount] = await Promise.all([page.locator('#line-0-price').boundingBox(), page.locator('#line-0-discount').boundingBox()])
      return Math.abs((price?.y ?? 0) - (discount?.y ?? 999))
    }).toBeLessThan(4)
    await expect.poll(() => gapBelowHeader(page)).toBeGreaterThanOrEqual(12)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-detail-table-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a line is added to a new order at 1440x900 THEN it is the same one-row table with the discount inline', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockShell(page)
    const part = createMockInventoryItem({ id: 'part-1', sku: 'OF-1007-MAH', name: 'Ölfilter Mahle Modell 7', price: 67 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([part]) }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))
    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OF-1007-MAH/ }).click()
    await expect(page.locator('#line-0-price')).toHaveValue('67,00')
    await expect(page.getByRole('columnheader', { name: deSales.orders.create.columns.discount })).toBeVisible()
    await expect.poll(async () => {
      const [price, discount] = await Promise.all([page.locator('#line-0-price').boundingBox(), page.locator('#line-0-discount').boundingBox()])
      return Math.abs((price?.y ?? 0) - (discount?.y ?? 999))
    }).toBeLessThan(4)
    await expect.poll(() => gapBelowHeader(page)).toBeGreaterThanOrEqual(16)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-create-table-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN an order opens at 768x1024 THEN the lines start on the first screen', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openEditableOrder(page, 768, 1024)
    await expect(page.locator('#line-0-quantity')).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('sales-order-vehicle')).toContainText('WVWZZZ1JZXW000001')
    await expect.poll(() => partiesOverflow(page)).toBeLessThanOrEqual(0)
    // A field reached by keyboard is not left behind the sticky totals.
    await page.locator('#line-1-price').focus()
    await expectAboveTotals(page, '#line-1-price')
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(() => gapBelowHeader(page)).toBeGreaterThanOrEqual(12)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-detail-table-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN an order opens at 390x844 THEN the lines stay cards below a compact header', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openEditableOrder(page, 390, 844)
    await expect(page.getByRole('columnheader', { name: deSales.orders.create.columns.price })).toBeHidden()
    await expect.poll(() => gapBelowHeader(page)).toBeGreaterThanOrEqual(12)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('sales-order-detail-cards-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Invoice card of a stored sales order (AUT-3375)', () => {
  for (const width of [1280, 1440]) {
    test(`WHEN an invoiced order with a credit note opens at ${width}px THEN the invoice card holds its button and credit note`, async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await mockShell(page)
      const invoiced = {
        ...editableOrder,
        id: 'so-lines-3',
        status: 'INVOICED',
        invoice: { id: 'inv-lines-3', invoice_number: 'RE-2026-0085', draft_number: 'RE-D-85', status: 'FINALIZED' },
      }
      const note = createMockCreditNote({ id: 'cn-lines-3', originalInvoiceId: 'inv-lines-3', totalGross: '232.80' })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${invoiced.id}`), (route) => route.fulfill({ json: invoiced }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-lines-3'), (route) =>
        route.fulfill({
          json: {
            ...invoiced.invoice,
            date: '2026-01-15', total_net: '804.00', total_tax: '160.80', total_gross: '964.80', items: [], customer: invoiced.customer,
            paid_amount: '0.00', outstanding_amount: '732.00', credited_amount: '232.80',
          },
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-lines-3/credit-notes'), (route) =>
        route.fulfill({ json: createMockInvoiceCreditContext({ coverageStatus: 'PARTIALLY_CREDITED', creditNotes: [note] }) }),
      )
      await new AutoCorePage(page, invoiced.order_number).navigate(`/sales-orders/${invoiced.id}`)

      const card = page.getByTestId('sales-order-invoice-card')
      await expect(card.getByRole('button', { name: deSales.orders.detail.return })).toBeVisible()
      await expect(card.locator('a[href="/finance/credit-notes/cn-lines-3"]')).toBeVisible()
      await expect.poll(() => cardOverflow(page, 'sales-order-invoice-card')).toBeLessThanOrEqual(0)
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`sales-order-detail-invoice-card-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
