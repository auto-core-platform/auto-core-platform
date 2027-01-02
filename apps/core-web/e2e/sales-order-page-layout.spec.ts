import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem, createMockListResponse, createMockSalesOrder, createMockVehicle } from './utils/mock-factories'
import { mockPartPrices } from './utils/mock-part-prices'
import { heightOf } from './utils/height-of'
import { controlsShorterThan44, expectNoPageScroll, expectWorkStartsHigh } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { RecordPagePOM } from './pom/RecordPagePOM'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import { expectBarButtonHeight } from './utils/bar-button'

/** AUT-4719: the lines start high, the context stands beside them, and "⋯" holds every step but the next one. */

const ORDER_ID = 'so-page'
const detail = deSales.orders.detail
const base = {
  ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-0920', status: 'CONFIRMED', total_amount: '268.00' }),
  vehicle: { ...createMockVehicle(), vin: 'WVWZZZ1JZXW000001' },
  notes: 'Abholung Freitag',
  scanner_number: 'KA-2026-0920',
  scanner_barcode_svg: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"><rect width="200" height="40"/></svg>',
  items: [0, 1].map((index) => ({
    id: `p${index}`,
    catalog_item_id: `part-${index}`,
    catalog_item: { sku: `OF-100${index}-MAH`, unit: 'pcs' },
    description: `Ölfilter Modell ${index}`,
    quantity: '2',
    picked_quantity: index === 0 ? '1' : '0',
    tax_rate: '20',
    unit_price: '67',
    total: '134',
  })),
}
const invoiced = {
  ...base,
  status: 'INVOICED',
  invoice: { id: 'inv-page', invoice_number: 'RE-2026-0092', status: 'FINALIZED' },
}

async function openPage(page: Page, width: number, height: number, order: object = base) {
  await page.setViewportSize({ width, height })
  await mockScopeContextHandshake(page)
  await mockPartPrices(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  // The palette reads the bays.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) =>
    route.fulfill({ json: base.items.map((item) => ({ catalog_item_id: item.catalog_item_id, quantity_available: '12' })) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) => route.fulfill({ json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${base.customer.id}`), (route) =>
    route.fulfill({ json: { ...base.customer, vehicles: [base.vehicle] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-page'), (route) =>
    route.fulfill({
      json: {
        ...invoiced.invoice,
        date: '2026-01-15', total_net: '268.00', total_tax: '53.60', total_gross: '321.60', items: [], customer: base.customer,
        paid_amount: '0.00', outstanding_amount: '321.60', credited_amount: '0.00',
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-page/credit-notes'), (route) => route.fulfill({ json: { creditNotes: [] } }))
  await new AutoCorePage(page, base.order_number).navigate(`/sales-orders/${ORDER_ID}`)
  await expect(page.getByTestId('document-totals')).toBeVisible()
}

const boxOf = async (page: Page, testId: string) => (await page.getByTestId(testId).boundingBox())!
/** Filled buttons of the whole page: the main action in the bar at its end. */
const filled = (page: Page) => page.locator('main').locator('button.bg-primary, a.bg-primary')

test('WHEN an invoiced order opens at 1440x900 THEN its lines start above 350px and the context stands beside them', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openPage(page, 1440, 900, invoiced)
  const firstLine = page.getByRole('row').filter({ hasText: 'OF-1000-MAH' })
  await expect(page.getByTestId('sales-order-invoice-card')).toContainText('RE-2026-0092')
  await expect.poll(async () => (await firstLine.boundingBox())?.y ?? 999).toBeLessThan(350)
  await expect(async () => {
    const [main, aside] = [await boxOf(page, 'document-main'), await boxOf(page, 'document-aside')]
    expect(aside.x).toBeGreaterThanOrEqual(main.x + main.width)
    expect(Math.abs(aside.y - main.y)).toBeLessThanOrEqual(1)
  }).toPass({ timeout: 10_000 })
  await expect(page.getByTestId('document-aside')).toContainText('Abholung Freitag')
  // Only the payment is left: no "⋯", and "Verrechnet" only as the status.
  await expect(filled(page)).toHaveText([detail.next.recordPayment])
  const recordPage = new RecordPagePOM(page)
  for (const id of ['salesOrder.releasePicks', 'salesOrder.delete', 'salesOrder.createInvoice']) {
    await recordPage.expectNotOffered(id)
  }
  await expect(page.getByRole('button', { name: detail.partiesChange })).toHaveCount(0)
  await expect(page.getByText(detail.lockedTitle)).toHaveCount(0)
  await expectNoPageScroll(page)
  expect(problems).toEqual([])
  await testInfo.attach('sales-order-page-invoiced-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
})

/** AUT-4781: a long name in dark mode, and normal data with the large text of the phone settings. */
for (const { look, dark, rootFont, customer } of [
  { look: 'long-name-dark', dark: true, rootFont: '16px', customer: { ...base.customer, type: 'COMPANY', company_name: 'Autohandel und Fahrzeugtechnik Mustermann-Beispielhuber GmbH' } },
  { look: 'large-text', dark: false, rootFont: '20px', customer: base.customer },
]) {
  test(`WHEN an order opens on a phone (${look}) THEN one row, two facts and the lines show, and the rest is one tap away`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await page.addInitScript((size) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = size }), rootFont)
    await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
    await openPage(page, 390, 844, { ...base, customer })
    const recordPage = new RecordPagePOM(page)
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toBeHidden()
    await expect(recordPage.back).toHaveAttribute('href', '/sales-orders')
    const { facts } = recordPage
    await expect(facts.getByRole('term')).toHaveText([detail.customer, detail.vehicle])
    if (rootFont === '16px') await expectBarButtonHeight(recordPage.mainAction)
    await expectNoPageScroll(page)
    expect(await controlsShorterThan44(recordPage.header)).toEqual([])
    expect(await controlsShorterThan44(facts)).toEqual([])
    await testInfo.attach(`sales-order-phone-head-${look}-de-390`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    await recordPage.showAllFacts()
    await expect(facts).toContainText('WVWZZZ1JZXW000001')
    await expect(facts).toContainText('Hauptstraße 1, 1010 Wien')
    await expect(facts.getByRole('button', { name: detail.partiesChange })).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach(`sales-order-phone-facts-${look}-de-390`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    await recordPage.step('salesOrder.printDeliveryNote')
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('group', { name: deCommon.recordPage.documents })).toBeVisible()
    await expect(menu.getByTestId('sales-order-barcode')).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach(`sales-order-phone-menu-${look}-de-390`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    // On a low screen the menu scrolls, so the scanner code at its end is still reached.
    await page.setViewportSize({ width: 375, height: 480 })
    await expect.poll(async () => {
      const box = (await menu.boundingBox())!
      return box.y + box.height
    }).toBeLessThanOrEqual(480)
    await menu.hover()
    await page.mouse.wheel(0, 1000)
    await expect(menu.getByTestId('sales-order-barcode')).toBeInViewport({ ratio: 1 })
    expect(problems).toEqual([])
  })
}

/** AUT-4781: a word wider than the space beside "Mehr" breaks instead of running under the button. */
test('WHEN the customer name is one long word at 320px THEN it does not run under "Mehr" or "Weniger"', async ({ page }, testInfo) => {
  await openPage(page, 320, 700, { ...base, customer: { ...base.customer, type: 'COMPANY', company_name: 'Kraftfahrzeughandelsgesellschaft mbH' } })
  const { facts } = new RecordPagePOM(page)
  // 12 px is the padding inside the button.
  const underTheButton = async () => {
    const name = (await facts.getByRole('link').first().boundingBox())!
    const toggle = (await facts.locator('button[aria-expanded]').boundingBox())!
    return Math.round(name.x + name.width - toggle.x)
  }
  await expect.poll(underTheButton).toBeLessThanOrEqual(12)
  await new RecordPagePOM(page).showAllFacts()
  await expect.poll(underTheButton).toBeLessThanOrEqual(12)
  await expectNoPageScroll(page)
  await testInfo.attach('sales-order-phone-long-word-de-320', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
})

for (const width of [768, 390]) {
  test(`WHEN an invoiced order opens at ${width}px THEN the context follows below the lines`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openPage(page, width, 900, invoiced)
    await expect(page.getByTestId('sales-order-invoice-card')).toContainText('RE-2026-0092')
    await expect.poll(async () => {
      const [main, aside] = [await boxOf(page, 'document-main'), await boxOf(page, 'document-aside')]
      return aside.y - (main.y + main.height)
    }).toBeGreaterThanOrEqual(0)
    await expectNoPageScroll(page)
    if (width === 390) await expectWorkStartsHigh(page, page.getByText(base.items[0].description))
    expect(problems).toEqual([])
    await testInfo.attach(`sales-order-page-invoiced-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
}

test('WHEN an open order shows THEN customer, vehicle and payer stand once, compact below the title, with the billing address', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openPage(page, 1440, 900)
  const main = page.locator('main')
  await expect(main.locator('a[href^="/customers/"]')).toHaveCount(1)
  await expect(main.locator('a[href^="/vehicles/"]')).toHaveCount(1)
  await expect(main.getByText('WVWZZZ1JZXW000001')).toHaveCount(1)
  const change = page.getByRole('button', { name: detail.partiesChange })
  await expect(change).toHaveCount(1)
  await expect.poll(async () => {
    const [customer, vehicle] = [await boxOf(page, 'sales-order-customer'), await boxOf(page, 'sales-order-vehicle')]
    return Math.abs(customer.y - vehicle.y)
  }).toBeLessThanOrEqual(1)
  // The documents stand in the title line, beside the order number.
  const documents = page.getByRole('button', { name: deCommon.recordPage.documents, exact: true })
  await expect.poll(async () => {
    const [title, menu] = [(await page.getByRole('heading', { level: 1 }).boundingBox())!, (await documents.boundingBox())!]
    return Math.abs(title.y + title.height / 2 - (menu.y + menu.height / 2))
  }).toBeLessThanOrEqual(8)
  // The payer with its address may take a second row, not more.
  await expect.poll(async () => (await boxOf(page, 'document-facts')).height).toBeLessThan(70)
  await expect(page.getByTestId('sales-order-bill-to-value')).toContainText(`${detail.billTo.self} · Hauptstraße 1, 1010 Wien`)
  // The context keeps its column in every state, so nothing jumps between them.
  await expect(async () => {
    const [lines, aside] = [await boxOf(page, 'document-main'), await boxOf(page, 'document-aside')]
    expect(lines.width).toBeGreaterThan(800)
    expect(aside.x).toBeGreaterThanOrEqual(lines.x + lines.width)
  }).toPass({ timeout: 10_000 })
  await expect(page.getByTestId('document-aside')).toContainText('Abholung Freitag')
  // One filled button: the next useful step.
  await expect(filled(page)).toHaveText([detail.createInvoice])
  expect(problems).toEqual([])
  await testInfo.attach('sales-order-page-open-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN only the keyboard is used THEN "Ändern" opens all three fields and closing returns to it', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openPage(page, 1440, 900)
  const change = page.getByRole('button', { name: detail.partiesChange })
  await change.focus()
  await page.keyboard.press('Enter')
  const fields = page.getByTestId('sales-order-parties-editor')
  await expect(fields.getByRole('combobox')).toHaveCount(3)
  await expect(fields.getByRole('combobox', { name: detail.billTo.title })).toBeVisible()
  await expect(fields.getByRole('combobox', { name: deSales.orders.create.vehicleLabel })).toBeVisible()
  await testInfo.attach('sales-order-page-change-parties-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('button', { name: detail.partiesClose }).focus()
  await page.keyboard.press('Enter')
  await expect(fields).toHaveCount(0)
  await expect(change).toBeFocused()
  // Work goes on elsewhere: the button does not take the focus back.
  await page.locator('#line-0-quantity').focus()
  await page.locator('#line-0-quantity').fill('3')
  await expect(page.locator('#line-0-quantity')).toBeFocused()
  expect(problems).toEqual([])
})

test('WHEN "⋯" and the status open with the keyboard THEN every other step is there, the ending ones last and red, and Cmd+K has them too', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openPage(page, 1440, 900, { ...base, status: 'DRAFT' })
  const recordPage = new RecordPagePOM(page)
  const menuEntries = page.getByRole('menu').getByRole('menuitem')
  await recordPage.expectOffered('salesOrder.releasePicks')
  const { control: remove, opener: more } = await recordPage.openByKeyboard('salesOrder.delete')
  await expect(remove).toHaveText(deSales.shared.delete)
  await expect(remove).toHaveClass(/text-destructive/)
  await expect(menuEntries.last()).toHaveAttribute('data-action-id', 'salesOrder.delete')
  await testInfo.attach('sales-order-page-more-menu-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  await page.keyboard.press('End')
  await expect(remove).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(more).toBeFocused()
  // The same for the two others that ask first.
  await expect(await recordPage.step('salesOrder.advanceStatus')).toHaveText(detail.advance.confirm)
  const cancel = await recordPage.step('salesOrder.cancel')
  await expect(cancel).toHaveText(detail.cancel.action)
  await expect(cancel).toHaveClass(/text-destructive/)
  await expect(menuEntries.last()).toHaveAttribute('data-action-id', 'salesOrder.cancel')
  await recordPage.close()
  for (const [id, dialog] of [['salesOrder.releasePicks', 'alertdialog'], ['salesOrder.cancel', 'dialog']] as const) {
    const opener = await recordPage.runByKeyboard(id)
    await expect(page.getByRole(dialog)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole(dialog)).toHaveCount(0)
    await expect(opener).toBeFocused()
  }

  await page.keyboard.press('ControlOrMeta+k')
  const ids = ['advanceStatus', 'releasePicks', 'cancel', 'delete', 'createInvoice', 'changeCustomer']
  for (const id of ids) {
    await expect(page.getByRole('option').and(page.locator(`[data-action-id="salesOrder.${id}"]`)), id).toHaveCount(1)
  }
  await expect(page.getByRole('option', { name: detail.billTo.change })).toHaveCount(1)
  expect(problems).toEqual([])
})

test('WHEN sending or rejecting a quote is called off THEN the focus returns to "⋯"', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await openPage(page, 1440, 900, { ...base, status: 'QUOTE', quote_valid_until: '2099-12-31' })
  const recordPage = new RecordPagePOM(page)
  for (const id of ['salesQuote.send', 'salesQuote.reject']) {
    const opener = await recordPage.runByKeyboard(id)
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(opener).toBeFocused()
  }
  expect(problems).toEqual([])
  await testInfo.attach('sales-order-page-quote-menu-focus-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the invoice is not possible yet THEN the reason is readable with the menu closed', async ({ page }, testInfo) => {
  await openPage(page, 390, 844, { ...base, items: [], total_amount: '0.00' })
  await expect(page.getByTestId('document-totals').getByTestId('disabled-reason')).toHaveText(detail.next.reason.noItems)
  const recordPage = new RecordPagePOM(page)
  await recordPage.expectBlocked('salesOrder.createInvoice', detail.next.reason.noItems)
  await recordPage.step('salesOrder.cancel')
  await expectNoPageScroll(page)
  await testInfo.attach('sales-order-page-no-items-de-390', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
})

for (const { name, order } of [
  { name: 'walk-in', order: { ...base, vehicle: null, customer: { ...base.customer, first_name: 'Lauf', last_name: 'Kundschaft', is_walk_in: true } } },
  { name: 'quote', order: { ...base, status: 'QUOTE', quote_valid_until: '2026-12-31' } },
  { name: 'cancelled', order: { ...base, status: 'CANCELLED', cancel_reason: 'Kunde hat abgesagt' } },
]) {
  test(`WHEN a ${name} order opens THEN the new layout holds at 1440px`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openPage(page, 1440, 900, order)
    // At most one next step is filled; a cancelled order has none.
    await expect(filled(page)).toHaveCount(name === 'cancelled' ? 0 : 1)
    if (name !== 'cancelled') await expectBarButtonHeight(new RecordPagePOM(page).mainAction)
    await expect(page.getByRole('button', { name: detail.partiesChange })).toHaveCount(name === 'quote' ? 1 : 0)
    if (name === 'cancelled') {
      await expect(async () => {
        const reason = await boxOf(page, 'sales-order-cancelled-card')
        expect(reason.y + reason.height).toBeLessThanOrEqual((await boxOf(page, 'document-main')).y)
      }).toPass({ timeout: 10_000 })
    }
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach(`sales-order-page-${name}-de-1440`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN a new order has no customer yet THEN the page says why gross is empty and the button names the result', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockScopeContextHandshake(page)
  await mockPartPrices(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill({ json: [] }))
  const part = createMockInventoryItem({ id: 'part-1', sku: 'OF-1007-MAH', name: 'Ölfilter Modell 7', price: 67 })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([part]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
  await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
  await page.getByRole('option', { name: /OF-1007-MAH/ }).click()

  await expect(page.getByTestId('order-total-gross-reason')).toHaveText(deSales.orders.totals.grossPending)
  await expect(page.getByRole('button', { name: deSales.orders.create.done, exact: true })).toBeVisible()
  // The notes stand on one line with the customer field.
  await expect.poll(async () => {
    const [customer, notes] = await Promise.all([
      page.getByRole('combobox', { name: new RegExp(deSales.orders.create.selectCustomer) }).boundingBox(),
      page.getByLabel(deSales.orders.create.internalNotes).boundingBox(),
    ])
    return Math.abs(customer!.y - notes!.y)
  }).toBeLessThanOrEqual(1)
  expect(problems).toEqual([])
  await testInfo.attach('sales-order-page-new-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
})

for (const width of [1440, 768]) {
  test(`WHEN an open order has a follow-up order at ${width}px THEN the link stands with the notes ${width === 1440 ? 'beside' : 'below'} the lines`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openPage(page, width, 900, { ...base, follow_ups: [{ id: 'so-next', order_number: 'SO-2026-0921' }] })
    await expect(page.getByTestId('document-aside')).toContainText('SO-2026-0921')
    await expect(page.getByTestId('document-aside')).toContainText('Abholung Freitag')
    await expect(async () => {
      const [main, aside] = [await boxOf(page, 'document-main'), await boxOf(page, 'document-aside')]
      if (width === 1440) expect(aside.x).toBeGreaterThanOrEqual(main.x + main.width)
      else expect(aside.y).toBeGreaterThanOrEqual(main.y + main.height)
    }).toPass({ timeout: 10_000 })
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach(`sales-order-page-linked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

for (const { parts, width } of [{ parts: 1, width: 1440 }, { parts: 2, width: 1440 }, { parts: 1, width: 390 }]) {
  test(`WHEN ${parts} part(s) are missing at ${width}px THEN one line says so and the rest can be billed`, async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    const items = base.items.map((item, index) => (index < parts ? { ...item, quantity: '20', total: '1340' } : item))
    await openPage(page, width, 900, { ...base, site_id: 'site-1', items })
    const notice = page.getByTestId('document-notices')
    const missing = notice.getByTestId('sales-order-shortage')
    await expect(missing).toHaveCount(1)
    await expect(missing).toContainText(`${detail.shortage.title} · OF-1000-MAH`)
    if (width === 1440) await expect.poll(async () => (await boxOf(page, 'document-notices')).height).toBeLessThan(45)
    // The second part stands behind "+1", also with the keyboard.
    const more = notice.getByRole('button')
    await expect(more).toHaveCount(parts - 1)
    if (parts === 2) {
      await expect(more).toHaveText('+1')
      await more.press('Enter')
      await expect(more).toHaveAttribute('aria-expanded', 'true')
      await expect(missing).toHaveCount(2)
    }
    // Billing what is there stands beside the main action, on a phone in "⋯".
    const partial = page.getByTestId('document-totals').getByRole('button', { name: detail.partial.action })
    if (width === 1440) await expect(partial).toBeVisible()
    else {
      await expect(partial).toBeHidden()
      await new RecordPagePOM(page).expectOffered('salesOrder.createPartialInvoice')
    }
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach(`sales-order-page-shortage-${parts}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test.describe('dark', () => {
  test.use({ colorScheme: 'dark' })

  for (const { name, order } of [{ name: 'open', order: base }, { name: 'invoiced', order: invoiced }]) {
    test(`WHEN an ${name} order opens in dark THEN the layout holds`, async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await openPage(page, 1440, 900, order)
      await expect(page.locator('html')).toHaveClass(/dark/)
      await expect(page.locator('main').getByRole('button', { name: deCommon.recordPage.documents, exact: true })).toBeVisible()
      if (name === 'open') await new RecordPagePOM(page).step('salesOrder.releasePicks')
      else await expect(page.getByTestId('sales-order-invoice-card')).toContainText('RE-2026-0092')
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`sales-order-page-${name}-dark-de-1440`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    })
  }
})

/** AUT-4731: "Kassieren" on a phone, opened and left with the keyboard. */
test('WHEN "Kassieren" opens with the keyboard at 390px THEN amount and method fit the phone', async ({ page }, testInfo) => {
  const problems = trackErrors(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/checkout`), (route) =>
    route.fulfill({
      json: {
        recipientName: 'Barverkauf',
        recipientEmail: null,
        gross: '321.60',
        downPayments: '50.00',
        amountToPay: '271.60',
        paymentWay: 'EXTERNAL_KASSE',
        registers: [],
        blocker: null,
        invoice: null,
      },
    }),
  )
  await openPage(page, 390, 844, { ...base, customer: { ...base.customer, is_walk_in: true } })
  // For a walk-in customer it is the one main action, in the bar at the end of the page.
  await expect(filled(page)).toHaveText([detail.checkout.action])
  const recordPage = new RecordPagePOM(page)
  await expect.poll(heightOf(await recordPage.step('salesOrder.checkout'))).toBeGreaterThanOrEqual(44)
  const trigger = await recordPage.runByKeyboard('salesOrder.checkout')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('checkout-amount')).toContainText('271,60')
  await expect.poll(heightOf(dialog.getByRole('radio', { name: deFinance.register.card }))).toBeGreaterThanOrEqual(44)
  await expect.poll(heightOf(dialog.getByRole('button', { name: deFinance.register.take }))).toBeGreaterThanOrEqual(44)
  await expectNoPageScroll(page)
  await testInfo.attach('aut-4731-checkout-dialog-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(problems).toEqual([])
})

test('WHEN the screen is very wide THEN the order takes more of it and the context grows most in proportion (AUT-4962)', async ({ page }, testInfo) => {
  await openPage(page, 2000, 1100)
  const before = { main: (await boxOf(page, 'document-main')).width, aside: (await boxOf(page, 'document-aside')).width }
  await page.setViewportSize({ width: 2400, height: 1200 })
  await expect(async () => {
    const [main, aside] = [await boxOf(page, 'document-main'), await boxOf(page, 'document-aside')]
    expect(main.width).toBeGreaterThan(before.main)
    expect(aside.width / before.aside).toBeGreaterThan(main.width / before.main)
  }).toPass({ timeout: 10_000 })
  await expectNoPageScroll(page)
  await testInfo.attach('sales-order-wide-de-2400', { body: await page.screenshot(), contentType: 'image/png' })
})
