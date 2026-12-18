import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { createMockWorkshopOrder } from './utils/mock-factories'

/**
 * AUT-2632: order, task subtotal and invoice show the server's rounded amounts
 * (1.5 x 96.33 + 0.35 x 118.17 = 144.50 + 41.36 = 185.86, VAT 37.17, gross 223.03).
 */
/** German currency text: `€ 185,86` (the space can be a no-break space). */
const euro = (value: string) => new RegExp(`€\\s${value}(?!\\d)`)

const INVOICE_ID = 'inv-money-1'
const ORDER_ID = 'wo-money-1'

const LINES = [
  { id: 'li-1', description: 'Arbeit A', qty: 1.5, unitPrice: 96.33, net: '144.50' },
  { id: 'li-2', description: 'Arbeit B', qty: 0.35, unitPrice: 118.17, net: '41.36' },
]

const invoice = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0078',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '185.86',
  total_tax: '37.17',
  total_gross: '223.03',
  tax_mode: 'STANDARD',
  workshop_order_id: ORDER_ID,
  customer_id: 'cust-money-1',
  customer: { id: 'cust-money-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null },
  tax_breakdown: [{ rate: '20.00', net: '185.86', tax: '37.17', gross: '223.03' }],
  items: LINES.map((line) => ({
    id: `item-${line.id}`,
    workshop_task_line_item_id: line.id,
    description: line.description,
    quantity: String(line.qty),
    unit_price: line.unitPrice.toFixed(2),
    tax_rate: 20,
    net_amount: line.net,
  })),
}

const order = {
  ...createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-0090',
    status: 'INVOICED',
    tasks: [
      {
        id: 'task-1',
        title: 'Service',
        done: true,
        status: 'DONE',
        mechanicNotes: '',
        lineItems: LINES.map((line) => ({
          id: line.id,
          type: 'LABOR' as const,
          itemNo: 'LAB',
          description: line.description,
          qty: line.qty,
          unitPrice: line.unitPrice,
        })),
      },
    ],
  }),
  invoice: { id: INVOICE_ID },
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function mockBackend(page: Page) {
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, `/api/sales/invoices/${INVOICE_ID}`, invoice)
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, order)
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/estimates`, [])
  await mockJson(page, `/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID,
    invoiceStatus: 'ISSUED',
    rksvMode: 'REQUIRED_EXTERNAL_KASSE',
    payment: null,
  })
  await mockJson(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '223.03',
    creditNotes: [],
  })
}

for (const width of [375, 1280] as const) {
  test.describe(`Money on one calculation path, ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await mockBackend(page)
    })

    test(`WHEN the invoice detail opens THEN the task subtotal is 185,86 like the net row (${width})`, async ({ page }, testInfo) => {
      await page.goto(`/sales/invoices/${INVOICE_ID}`)
      await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0078' })).toBeVisible()

      // AUT-2549: below 640px the lines are a row list, so the subtotal is a flex row, not a table row.
      const isPhone = width < 640
      const subtotalRow = isPhone
        ? page.locator('div.flex.justify-between').filter({ hasText: 'Aufgabensumme' })
        : page.getByRole('row').filter({ hasText: 'Aufgabensumme' })
      await expect(subtotalRow).toContainText(euro('185,86'))
      await expect(subtotalRow).not.toContainText(euro('185,85'))
      const netRow = page.locator('div.flex.justify-between', { hasText: /^Netto/ }).first()
      await expect(netRow).toContainText(euro('185,86'))
      // The table scrolls sideways on a phone: bring the amount cell, and with it the right-aligned label, into view.
      await (isPhone ? subtotalRow : subtotalRow.getByRole('cell').last()).scrollIntoViewIfNeeded()
      await expect(subtotalRow.getByText('Aufgabensumme')).toBeInViewport()
      await expect(subtotalRow.getByText(euro('185,86'))).toBeInViewport()
      await testInfo.attach(`invoice-task-subtotal-185-86-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN the order with an issued invoice opens THEN the footer shows the invoice gross 223,03 (${width})`, async ({ page }, testInfo) => {
      await page.goto(`/workshop/orders/${ORDER_ID}`)
      // The footer (DocumentTotalsBar, AUT-2719) shows the issued invoice's own net, VAT and gross.
      const gross = page.getByTestId('checkout-gross')
      await expect(gross).toBeVisible()
      await expect(gross).toContainText(euro('223,03'))
      await expect(gross).not.toContainText(euro('223,02'))
      await expect(page.getByTestId('checkout-net')).toContainText(euro('185,86'))
      await expect(page.getByTestId('checkout-vat-20')).toContainText(euro('37,17'))
      // The task card of the same order shows the rounded line sum, not 185,85.
      const main = page.getByRole('main')
      await expect(main).toContainText(euro('185,86'))
      await expect(main).not.toContainText(euro('185,85'))
      await testInfo.attach(`order-footer-gross-223-03-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
