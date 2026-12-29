import { expect, test, type Locator, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { heightOf } from './utils/height-of'
import { createMockSalesOrder } from './utils/mock-factories'
import { mockPartPrices } from './utils/mock-part-prices'
import { expectNoPageScroll } from './utils/phone-layout'
import { openLineMenu } from './utils/sales-order-more-menu'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { settledBoxes } from './utils/settled-boxes'
import { trackErrors } from './utils/track-errors'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-4718: the lines of an open and of an invoiced order are the same table. */

const ORDER_ID = 'so-columns'
const line = (index: number, extra: object) => ({
  id: `c${index}`,
  catalog_item_id: `part-${index}`,
  catalog_item: { sku: `OF-100${index}-MAH`, unit: 'pcs' },
  description: `Ölfilter Modell ${index}`,
  quantity: '2',
  picked_quantity: '0',
  tax_rate: '20',
  unit_price: '67',
  total: '134',
  ...extra,
})
const openOrder = {
  ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-0910', status: 'CONFIRMED', total_amount: '7000.00' }),
  items: [
    line(0, { line_discount_type: 'FLAT_AMOUNT', line_discount_value: '100', total: '34' }),
    line(1, {
      catalog_item: { sku: 'OIL-5W30', unit: 'l' },
      quantity: '4.5',
      picked_quantity: '4.5',
      unit_price: '1234.5',
      total: '5555.25',
    }),
    line(2, { catalog_item_id: null, catalog_item: null, description: 'Kleinmaterial' }),
    line(3, { quantity: '20', total: '1340' }),
  ],
}
const invoicedOrder = {
  ...openOrder,
  status: 'INVOICED',
  invoice: { id: 'inv-columns', invoice_number: 'RE-2026-0091', status: 'FINALIZED' },
}

async function openPage(page: Page, order: typeof openOrder) {
  const patches: Array<{ items: Array<Record<string, unknown>> }> = []
  await mockScopeContextHandshake(page)
  await mockPartPrices(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) =>
    route.fulfill({
      json: [
        { catalog_item_id: 'part-0', quantity_available: '12' },
        { catalog_item_id: 'part-1', quantity_available: '1' },
        { catalog_item_id: 'part-3', quantity_available: '3' },
      ],
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON())
    await route.fulfill({ json: order })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${order.customer.id}`), (route) =>
    route.fulfill({ json: { ...order.customer, vehicles: [] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-columns'), (route) =>
    route.fulfill({
      json: {
        ...invoicedOrder.invoice,
        date: '2026-01-15', total_net: '7000.00', total_tax: '1400.00', total_gross: '8400.00', items: [], customer: order.customer,
        paid_amount: '0.00', outstanding_amount: '8400.00', credited_amount: '0.00',
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-columns/credit-notes'), (route) => route.fulfill({ json: { creditNotes: [] } }))
  await new AutoCorePage(page, order.order_number).navigate(`/sales-orders/${ORDER_ID}`)
  await expect(page.getByTestId('document-totals')).toBeVisible()
  if (!('invoice' in order && order.invoice)) await expect(page.locator('#line-0-price')).toBeVisible()
  return patches
}

/** Right edge of what is written in an element: the last glyph, or the end of the text box of a field. */
const textEnd = (target: Locator) =>
  target.evaluate((element) => {
    if (element instanceof HTMLInputElement) {
      const style = getComputedStyle(element)
      return Math.round(element.getBoundingClientRect().right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth))
    }
    const range = document.createRange()
    range.selectNodeContents(element)
    return Math.round(Math.max(...[...range.getClientRects()].map((rect) => rect.right)))
  })

const headers = (page: Page) => page.getByRole('columnheader').filter({ hasText: /./ })
const header = (page: Page, name: string) => page.getByRole('columnheader', { name, exact: true })
const columns = deSales.orders.create.columns
const state = deSales.orders.detail.columns.state
const states = deSales.orders.detail.lineState
/** The frame of a field, "none" while it looks like text. */
const frame = (field: Locator) =>
  field.evaluate((element) => (/, 0\)$|\/ 0\)$|^transparent$/.test(getComputedStyle(element).borderTopColor) ? 'none' : 'visible'))

test('WHEN an open order shows at 1440px THEN numbers end under their headers and carry the unit', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openPage(page, openOrder)
  await expect(headers(page)).toHaveText(['#', columns.description, columns.qty, columns.price, columns.discount, state, columns.total])

  const row = page.getByRole('row').filter({ has: page.locator('#line-1-price') })
  await expect(row.getByText('l', { exact: true })).toBeVisible()
  await expect(page.getByRole('row').filter({ has: page.locator('#line-0-price') })).toContainText('Stk.')
  await expect(page.getByRole('row').filter({ has: page.locator('#line-2-price') })).not.toContainText('Stk.')
  expect(Math.abs((await textEnd(page.locator('#line-1-price'))) - (await textEnd(header(page, columns.price))))).toBeLessThanOrEqual(1)
  expect(Math.abs((await textEnd(row.getByText('5.555,25', { exact: true }))) - (await textEnd(header(page, columns.total))))).toBeLessThanOrEqual(1)
  expect(await textEnd(page.locator('#line-0-quantity'))).toBe(await textEnd(page.locator('#line-1-quantity')))
  // One statement per part, and none below the description.
  for (const [id, text, colour] of [
    ['c0', states.waiting, /text-muted-foreground/],
    ['c1', states.ready, /text-success/],
    ['c2', '–', /text-muted-foreground/],
    ['c3', states.missing_other.replace('{{quantity}}', '17'), /text-destructive/],
  ] as const) {
    await expect(page.getByTestId(`sales-order-line-state-${id}`)).toHaveText(text)
    await expect(page.getByTestId(`sales-order-line-state-${id}`)).toHaveClass(colour)
  }
  await expect(page.locator('[data-stock-state]')).toHaveCount(0)
  await expectNoPageScroll(page)
  await testInfo.attach('sales-order-line-columns-open-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  // A quantity with three decimals is readable in full.
  const quantity = page.locator('#line-3-quantity')
  await quantity.fill('12,375')
  await quantity.blur()
  await expect(quantity).toHaveValue('12,375')
  expect(await quantity.evaluate((input) => input.scrollWidth - input.clientWidth)).toBeLessThanOrEqual(0)
  expect(problems).toEqual([])
})

test('WHEN the same order is invoiced THEN it keeps the columns of the open order without "Stand"', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openPage(page, invoicedOrder)
  await expect(headers(page)).toHaveText(['#', columns.description, columns.qty, columns.price, columns.discount, columns.total])
  await expect(page.getByTestId('sales-order-discount-c0')).toContainText('−100,00 €')
  await expect(page.getByTestId('sales-order-discount-c1')).toContainText('–')
  const row = page.getByRole('row').filter({ hasText: 'OIL-5W30' })
  for (const [value, name] of [['1.234,50', columns.price], ['5.555,25', columns.total]] as const) {
    expect(Math.abs((await textEnd(row.getByRole('cell').filter({ hasText: value }))) - (await textEnd(header(page, name))))).toBeLessThanOrEqual(1)
  }
  await expectNoPageScroll(page)
  expect(problems).toEqual([])
  await testInfo.attach('sales-order-line-columns-invoiced-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a line is edited with the keyboard THEN the frame follows the focus, an error keeps it and the values are saved', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  const patches = await openPage(page, openOrder)
  const [quantity, price, discount] = ['quantity', 'price', 'discount'].map((name) => page.locator(`#line-0-${name}`))
  await expect.poll(() => frame(price)).toBe('none')
  await price.hover()
  await expect.poll(() => frame(price)).toBe('visible')

  await quantity.focus()
  await expect.poll(() => frame(quantity)).toBe('visible')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('3')
  await page.keyboard.press('Tab')
  await expect(price).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('70,50')
  await page.keyboard.press('Tab')
  await expect(discount).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('10')
  await page.keyboard.press('Tab')
  await expect.poll(() => patches.at(-1)?.items[0]).toMatchObject({ quantity: 3, unit_price: 70.5, line_discount_value: 10 })

  const description = page.locator('#line-2-description')
  await description.fill('')
  await description.blur()
  await expect(description).toHaveAttribute('aria-invalid', 'true')
  await page.mouse.move(0, 0)
  await expect.poll(() => frame(description)).toBe('visible')
  expect(problems).toEqual([])
  await testInfo.attach('sales-order-line-keyboard-error-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
})

test('@mobile WHEN the table is used by touch at 1024px THEN every field keeps its frame and the buttons are large enough', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await page.setViewportSize({ width: 1024, height: 1000 })
  await openPage(page, openOrder)
  await expect(header(page, columns.price)).toBeVisible()
  for (const name of ['description', 'quantity', 'price', 'discount']) {
    const field = page.locator(`#line-0-${name}`)
    expect(await frame(field), name).toBe('visible')
    await expect.poll(heightOf(field), name).toBeGreaterThanOrEqual(44)
  }
  // A three-digit discount stays readable in the larger touch font.
  await expect.poll(() => page.locator('#line-0-discount').evaluate((input) => input.scrollWidth - input.clientWidth)).toBeLessThanOrEqual(0)
  const lineMenu = await openLineMenu(page, 'Ölfilter Modell 1')
  await expect.poll(heightOf(lineMenu.getByRole('menuitem', { name: deSales.orders.detail.releaseLinePicks }))).toBeGreaterThanOrEqual(44)
  await page.keyboard.press('Escape')
  await expect(lineMenu).toHaveCount(0)
  await expect.poll(heightOf(page.getByRole('button', { name: deSales.orders.detail.pickLine }).first())).toBeGreaterThanOrEqual(44)
  await expectNoPageScroll(page)
  expect(problems).toEqual([])
  await testInfo.attach('sales-order-line-touch-de-1024', { body: await page.screenshot(), contentType: 'image/png' })
})

const LONG = 'Bremsbelagsatz Scheibenbremse Vorderachse mit Verschleißwarnkontakt'
const crowdedOrder = {
  ...openOrder,
  items: [
    line(0, { description: LONG, picked_quantity: '1' }),
    line(1, { quantity: '20', total: '1340' }),
    line(3, { quantity: '20', picked_quantity: '10', total: '1340' }),
  ],
}

for (const width of [1440, 1060, 390]) {
  test(`WHEN a line is crowded at ${width}px THEN its whole description and "Stand" stay readable`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await page.setViewportSize({ width, height: 900 })
    await openPage(page, crowdedOrder)

    const description = page.locator('#line-0-description')
    await expect(description).toHaveValue(LONG)
    expect(await description.evaluate((field) => [field.scrollHeight - field.clientHeight, field.scrollWidth - field.clientWidth])).toEqual([0, 0])
    // As before, Enter changes nothing and Tab goes on to the quantity.
    await description.focus()
    await page.keyboard.press('Enter')
    await expect(description).toHaveValue(LONG)
    await page.keyboard.press('Tab')
    await expect(page.locator('#line-0-quantity')).toBeFocused()

    // c0 is partly set aside, c1 and c3 lack parts: text and button of each stay inside their cell, beside each other.
    for (const id of ['c0', 'c1', 'c3']) {
      const state = page.getByTestId(`sales-order-line-state-${id}`)
      const cell = page.getByRole('cell').filter({ has: state })
      await expect(async () => {
        const boxes = await settledBoxes(page, { state, cell, button: cell.getByRole('button') })
        expect(boxes.button.x, `${id}: button beside the text`).toBeGreaterThanOrEqual(boxes.state.x + boxes.state.width - 1)
        expect(boxes.button.x + boxes.button.width, `${id}: button inside the cell`).toBeLessThanOrEqual(boxes.cell.x + boxes.cell.width + 1)
        expect(await state.evaluate((text) => text.scrollWidth - text.clientWidth), `${id}: text in full`).toBeLessThanOrEqual(0)
      }).toPass({ timeout: 10_000 })
    }

    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach(`sales-order-line-crowded-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
}
