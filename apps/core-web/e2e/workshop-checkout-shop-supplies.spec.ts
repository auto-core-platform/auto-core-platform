import { test, expect, type Page } from './fixtures/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { flowErrors, json } from './utils/stale-draft-world'
import { pageOverflow } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const orderId = 'wo-aut-4048'
const invoiceId = '70aa2593-fe13-493b-bb44-632d4fbf4048'

/** € 200,00 labor and an € 8,50 part; 3 % shop supplies on labor = € 6,00: gross 257,40 instead of 250,20. */
const lines = [
  { id: 'l-labor', type: 'LABOR' as const, itemNo: 'LAB', description: 'Bremsen', qty: 2, unitPrice: 100 },
  { id: 'l-part', type: 'PART' as const, itemNo: 'P-1', description: 'Dichtung', qty: 1, unitPrice: 8.5 },
]

const item = (id: string, lineId: string | null, description: string, quantity: string, price: string, supplies = false) => ({
  id,
  workshop_task_line_item_id: lineId,
  description,
  quantity,
  unit_price: price,
  tax_rate: 20,
  is_shop_supplies: supplies,
})

const draft = {
  id: invoiceId,
  status: 'DRAFT',
  invoice_number: null,
  draft_number: 'RE-D-4048',
  workshop_order_id: orderId,
  items: [
    item('i1', 'l-labor', 'Bremsen', '2', '100.00'),
    item('i2', 'l-part', 'Dichtung', '1', '8.50'),
    item('i3', null, 'Kleinmaterial', '1', '6.00', true),
  ],
  customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
  total_net: '214.50',
  total_tax: '42.90',
  total_gross: '257.40',
  tax_breakdown: [{ rate: '20.00', net: '214.50', tax: '42.90', gross: '257.40' }],
}

type Preview = 'surcharge' | 'none' | 'fails'

async function mockOrder(page: Page, preview: () => Preview) {
  const state = { drafted: false, issued: false }
  const order = createMockWorkshopOrder({
    id: orderId,
    order_number: 'WO-2026-4048',
    status: 'COMPLETED',
    tasks: [{ id: 't1', title: 'Service', done: true, status: 'DONE', mechanicNotes: '', lineItems: lines }],
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...order,
        status: state.issued ? 'INVOICED' : order.status,
        invoice: state.drafted ? { id: invoiceId } : null,
      }),
    }),
  )
  await json(page, `/api/workshop/orders/${orderId}/estimates`, [])
  await json(page, `/api/workshop/orders/${orderId}/check-in`, null)
  await json(page, `/api/workshop/orders/${orderId}/warranty-claims`, { data: [] })
  await json(page, `/api/vehicles/${order.vehicle.id}`, createMockVehicle())
  // Page routes win over the context default of AutoCorePage.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/billing-preview`), (route) => {
    const answer = preview()
    return route.fulfill({
      status: answer === 'fails' ? 500 : 200,
      contentType: 'application/json',
      body: JSON.stringify(
        answer === 'fails'
          ? { statusCode: 500, message: 'boom' }
          : { shop_supplies: answer === 'none' ? null : { percent: '3', net: '6.00', tax_rate: '20.00' } },
      ),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/drafts`), (route) => {
    state.drafted = true
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(draft) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${invoiceId}`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(state.issued ? { ...draft, status: 'ISSUED', invoice_number: 'RE-2026-4048' } : draft),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/issue`), (route) => {
    state.issued = true
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...draft, status: 'ISSUED', invoice_number: 'RE-2026-4048' }),
    })
  })
}

async function open(page: Page, language: 'de' | 'en', width: number) {
  await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
  if (language === 'en') {
    await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
  }
  const copy = language === 'en' ? enWorkshop : deWorkshop
  await new AutoCorePage(page, copy.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
  return copy
}

const gross = (page: Page) => page.getByTestId('checkout-gross')
const row = (page: Page) => page.getByTestId('checkout-shop-supplies')

for (const c of [
  { lang: 'de' as const, width: 1280, label: 'Kleinmaterial 3 %' },
  { lang: 'en' as const, width: 375, label: 'Shop supplies 3%' },
]) {
  test(`AUT-4048 ${c.lang.toUpperCase()} ${c.width}px: order, checkout, dialog and invoice show the same amount`, async ({ page }, testInfo) => {
    const errors = flowErrors(page)
    await mockOrder(page, () => 'surcharge')
    const copy = await open(page, c.lang, c.width)

    // Order: the footer of the closed checkout already includes the surcharge.
    await expect(gross(page)).toContainText(/257[,.]40/)
    await testInfo.attach(`aut-4048-order-footer-${c.lang}-${c.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    // Checkout before the draft: own row, part of the totals.
    await page.getByRole('button', { name: copy.checkout.primaryAction, exact: true }).click()
    await expect(row(page)).toContainText(c.label)
    await expect(row(page)).toContainText(/6[,.]00/)
    await expect(gross(page)).toContainText(/257[,.]40/)
    await row(page).scrollIntoViewIfNeeded()
    expect(await pageOverflow(page)).toBe(0)
    await testInfo.attach(`aut-4048-checkout-before-draft-${c.lang}-${c.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    // Draft: same row and totals, now from the draft.
    await page.getByRole('button', { name: copy.checkoutSummary.createDraft, exact: true }).click()
    const issue = page.getByRole('button', { name: copy.checkoutSummary.issue, exact: true })
    await expect(issue).toBeVisible()
    await expect(row(page)).toContainText(c.label)
    await expect(gross(page)).toContainText(/257[,.]40/)
    await testInfo.attach(`aut-4048-checkout-draft-${c.lang}-${c.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    // Dialog.
    await issue.click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByTestId('issue-confirm-summary')).toContainText(/257[,.]40/)
    await testInfo.attach(`aut-4048-issue-dialog-${c.lang}-${c.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    // Invoice: the issued amounts stay.
    await dialog.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(gross(page)).toContainText(/257[,.]40/)
    await testInfo.attach(`aut-4048-invoiced-${c.lang}-${c.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    expect(errors()).toEqual([])
  })
}

test('AUT-4048 DE 375px: without a surcharge there is no row and the totals stay', async ({ page }, testInfo) => {
  const errors = flowErrors(page)
  await mockOrder(page, () => 'none')
  const copy = await open(page, 'de', 375)

  await page.getByRole('button', { name: copy.checkout.primaryAction, exact: true }).click()
  await expect(gross(page)).toContainText('250,20')
  await expect(row(page)).toHaveCount(0)
  await testInfo.attach('aut-4048-no-surcharge-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  expect(errors()).toEqual([])
})

test('AUT-4048 DE 375px: a failed preview is said next to the totals and can be reloaded', async ({ page }, testInfo) => {
  let answer: Preview = 'fails'
  await mockOrder(page, () => answer)
  await open(page, 'de', 375)

  const error = page.getByTestId('checkout-shop-supplies-error')
  await expect(error).toContainText(deWorkshop.checkoutSummary.shopSuppliesError, { timeout: 20_000 })
  await testInfo.attach('aut-4048-preview-error-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

  answer = 'surcharge'
  await error.getByRole('button', { name: deWorkshop.checkoutSummary.shopSuppliesRetry }).click()
  await expect(gross(page)).toContainText('257,40')
  await expect(error).toHaveCount(0)
})
