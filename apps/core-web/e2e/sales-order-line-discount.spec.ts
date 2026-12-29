import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockInventoryItem, createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { RecordPagePOM } from './pom/RecordPagePOM'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

const PHONE = { width: 375, height: 812 }
const ORDER_ID = 'so-discount'
/** Mirrors DOCUMENT_AUTOSAVE_DEBOUNCE_MS (not importable into the e2e runner). */
const AUTOSAVE_DEBOUNCE_MS = 750

type Row = {
  id?: string
  catalog_item_id?: string | null
  description: string
  quantity: number | string
  unit_price: number | string
  line_discount_type?: string | null
  line_discount_value?: number | string | null
}

const valueInput = (page: Page, position: number) =>
  page.getByRole('textbox', { name: deSales.orders.create.discountValueAria.replace('{{index}}', String(position)) })
const typeSelect = (page: Page, position: number) =>
  page.getByRole('combobox', { name: deSales.orders.create.discountTypeAria.replace('{{index}}', String(position)) })

const percent = (value: number) => ({ line_discount_type: 'PERCENTAGE', line_discount_value: value })
const isWrite = (res: { url: () => string; request: () => { method: () => string } }) =>
  ['POST', 'PATCH'].includes(res.request().method()) && res.url().includes('/api/sales-orders')

/** Console errors, page errors and failed sales-order calls of the flow. */
function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('response', (res) => {
    if (res.url().includes('/api/sales-orders') && res.status() >= 400) errors.push(`${res.status()} ${res.url()}`)
  })
  return errors
}

/** What the API adds to a line: its net value and, for a part with a cost, whether that value is under it. */
function priceCheck(row: Row, partCost?: number) {
  const gross = Number(row.quantity) * Number(row.unit_price)
  const discount = Number(row.line_discount_value ?? 0)
  const total = gross - (row.line_discount_type === 'PERCENTAGE' ? (gross * discount) / 100 : discount)
  const belowCost = Boolean(row.catalog_item_id) && partCost !== undefined && total < partCost * Number(row.quantity)
  return { total: total.toFixed(2), below_cost: belowCost }
}

/** Stateful sales order API: every write replaces the lines, an omitted discount clears it, like the real update. */
async function mockSalesOrders(page: Page, stored: Row[], partCost?: number) {
  const customer = createMockCustomer({ id: 'cust-discount', first_name: 'Ada', last_name: 'Lovelace' })
  const part = createMockInventoryItem({ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 20 })
  const writes: Array<{ items: Row[] }> = []
  let rows = stored
  const order = () => ({
    ...createMockSalesOrder({ id: ORDER_ID, status: 'DRAFT', customer }),
    items: rows.map((row, index) => ({
      ...priceCheck(row, partCost),
      catalog_item_id: null,
      line_discount_type: null,
      line_discount_value: null,
      ...row,
      id: row.id ?? `line-${index + 1}`,
      tax_rate: '20',
      picked_quantity: '0',
    })),
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill({ json: createMockListResponse([customer]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ json: createMockListResponse([part]) }),
  )
  const write = (body: { items: Row[] }) => {
    writes.push(body)
    rows = body.items
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill({ json: createMockListResponse([]) })
      return
    }
    write(route.request().postDataJSON())
    await route.fulfill({ status: 201, json: order() })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') write(route.request().postDataJSON())
    await route.fulfill({ json: order() })
  })
  return { last: () => writes[writes.length - 1]?.items }
}

async function expectNoInvalidDiscount(page: Page) {
  await expect(page.getByText(deSales.orders.create.errors.discountInvalid)).toHaveCount(0)
}

test.describe('Sales order line discount (AUT-3353)', () => {
  test.use({ viewport: PHONE })

  test('stored order: typing 10 saves a percent discount, clearing removes it', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const api = await mockSalesOrders(page, [
      { id: 'line-free', description: 'Arbeit', quantity: '1', unit_price: '80' },
      { id: 'line-stock', catalog_item_id: 'part-1', description: 'Oil Filter', quantity: '1', unit_price: '20' },
    ])
    await page.goto(`/sales-orders/${ORDER_ID}`)

    for (const [position, id] of [[1, 'line-free'], [2, 'line-stock']] as const) {
      await expect(typeSelect(page, position)).toHaveValue('PERCENTAGE')
      const saved = page.waitForResponse(isWrite)
      await valueInput(page, position).fill('10')
      await saved
      expect(api.last()[position - 1]).toMatchObject({ id, ...percent(10) })
    }
    await expectNoInvalidDiscount(page)
    await expect(page.getByTestId('sales-order-discount-total')).toContainText('10,00')
    await expect(page.locator('span', { hasText: deCommon.documentSave.saved })).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-detail-discount-saved-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    // Clear in the same session (a reload would make 10 the form's start value), after pending saves ran out.
    await page.waitForTimeout(AUTOSAVE_DEBOUNCE_MS + 250)
    const cleared = page.waitForResponse(isWrite)
    await valueInput(page, 1).fill('')
    await cleared
    expect(api.last()[0]).not.toHaveProperty('line_discount_type')
    expect(api.last()[0]).not.toHaveProperty('line_discount_value')
    expect(api.last()[1]).toMatchObject(percent(10))
    await page.reload()
    await expect(valueInput(page, 1)).toHaveValue('')
    await expect(valueInput(page, 2)).toHaveValue('10,00')
    await expectNoInvalidDiscount(page)
    await testInfo.attach('sales-order-detail-discount-cleared-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('stored order: clearing an invalid value allows the invoice again', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await mockSalesOrders(page, [{ id: 'line-free', description: 'Arbeit', quantity: '1', unit_price: '80' }])
    await page.goto(`/sales-orders/${ORDER_ID}`)
    const recordPage = new RecordPagePOM(page)

    await valueInput(page, 1).fill('150')
    await expect(page.getByText(deSales.orders.create.errors.discountInvalid)).toBeVisible()
    await expect(await recordPage.step('salesOrder.createInvoice')).toBeDisabled()
    await recordPage.close()

    await valueInput(page, 1).fill('')
    await expectNoInvalidDiscount(page)
    await expect(await recordPage.step('salesOrder.createInvoice')).toBeEnabled()
    await recordPage.close()
    await testInfo.attach('sales-order-detail-discount-invalid-cleared-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('new order: typing 10 is enough on a free line and a stock line', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const api = await mockSalesOrders(page, [])
    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Ada Lovelace/i }).click()
    const addLine = page.getByRole('button', { name: deSales.orders.create.addLine })

    await addLine.click()
    await page.getByText(deSales.orders.create.freeLine).click()
    const created = page.waitForResponse(isWrite)
    await page.getByRole('textbox', { name: new RegExp(deSales.orders.create.columns.description) }).fill('Arbeit')
    await created
    await addLine.click()
    await page.getByRole('option', { name: /OIL-1/ }).click()

    for (const position of [1, 2]) {
      const saved = page.waitForResponse(
        (res) => isWrite(res) && Number(res.request().postDataJSON().items[position - 1]?.line_discount_value) === 10,
      )
      await valueInput(page, position).fill('10')
      await saved
    }
    expect(api.last()).toHaveLength(2)
    expect(api.last()[0]).toMatchObject({ description: 'Arbeit', ...percent(10) })
    expect(api.last()[1]).toMatchObject({ catalog_item_id: 'part-1', ...percent(10) })
    await expectNoInvalidDiscount(page)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-create-discount-free-and-stock-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('customer with 15 %: three parts are prefilled, one input sets all, a customer change asks (AUT-3381)', async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page)
    const api = await mockSalesOrders(page, [])
    const customers = [
      { id: 'cust-discount', first_name: 'Ada', last_name: 'Lovelace', parts_discount_percent: '15' },
      { id: 'cust-other', first_name: 'Bob', last_name: 'Byron', parts_discount_percent: '10' },
    ]
    const parts = ['Oil Filter', 'Air Filter', 'Brake Pad'].map((name, index) =>
      createMockInventoryItem({ id: `part-${index + 1}`, sku: `SKU-${index + 1}`, name, price: 20 }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse(customers.map((customer) => createMockCustomer(customer))) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse(parts) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-prices/resolve'), (route) => {
      const body = route.request().postDataJSON() as { customer_id: string; part_ids: string[] }
      const discount = customers.find((customer) => customer.id === body.customer_id)?.parts_discount_percent ?? '0'
      return route.fulfill({
        json: {
          items: body.part_ids.map((id) => ({
            catalog_item_id: id,
            unit_price: '20.00',
            discount_percent: discount,
            price_source: 'CUSTOMER_DISCOUNT',
          })),
        },
      })
    })
    const pickCustomer = async (name: RegExp) => {
      await page.getByRole('combobox').first().click()
      await page.getByRole('option', { name }).click()
    }

    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await pickCustomer(/Ada Lovelace/)
    for (const [index, part] of parts.entries()) {
      await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
      await page.getByRole('option', { name: new RegExp(part.sku) }).click()
      await expect(valueInput(page, index + 1)).toHaveValue('15,00')
    }
    await expect(page.getByTestId('sales-order-discount-total')).toContainText('9,00')

    await page.getByLabel(deSales.orders.discounts.allLabel).fill('20')
    await page.getByRole('button', { name: deSales.orders.discounts.apply }).click()
    await expect(valueInput(page, 3)).toHaveValue('20,00')
    await expect.poll(() => api.last()?.map((line) => Number(line.line_discount_value))).toEqual([20, 20, 20])

    await pickCustomer(/Bob Byron/)
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(deSales.orders.discounts.changeTitle)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-customer-change-discount-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: deSales.orders.discounts.adjust }).click()
    await expect(valueInput(page, 1)).toHaveValue('10,00')
    await expect.poll(() => api.last()?.map((line) => Number(line.line_discount_value))).toEqual([10, 10, 10])
    await expectNoInvalidDiscount(page)
    expect(errors).toEqual([])
  })

  test('WHEN a part goes under its cost or for nothing THEN line and invoice prompt say so (AUT-3378)', async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page)
    await mockSalesOrders(
      page,
      [
        { id: 'line-stock', catalog_item_id: 'part-1', description: 'Oil Filter', quantity: '1', unit_price: '85' },
        { id: 'line-free', description: 'Zugabe', quantity: '1', unit_price: '0' },
      ],
      35,
    )
    await page.goto(`/sales-orders/${ORDER_ID}`)
    const warnings = page.getByTestId('sales-order-price-warning')
    await expect(warnings).toHaveText([deSales.orders.priceWarning.zero])

    const price = page.getByRole('textbox', { name: new RegExp(deSales.orders.create.columns.price) }).first()
    await price.fill('20')
    await expect(warnings).toHaveText([deSales.orders.priceWarning.belowMinimum, deSales.orders.priceWarning.zero])

    await price.fill('85')
    await expect(warnings).toHaveText([deSales.orders.priceWarning.zero])
    await valueInput(page, 1).fill('70')
    await expect(warnings).toHaveText([deSales.orders.priceWarning.belowMinimum, deSales.orders.priceWarning.zero])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)

    await new RecordPagePOM(page).run('salesOrder.createInvoice')
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(`Oil Filter: ${deSales.orders.priceWarning.belowMinimum}`)
    await expect(dialog).toContainText(`Zugabe: ${deSales.orders.priceWarning.zero}`)
    await testInfo.attach('sales-order-invoice-price-warning-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})

