import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockSalesOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockSalesOrderSurroundings } from './utils/mock-sales-order-surroundings'
import { heightOf } from './utils/height-of'
import { pageOverflow } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import { openStatusMenu } from './utils/sales-order-more-menu'

const ORDER_ID = 'so-cancel'
const NUMBER = 'SO-2026-33'
const REASON = 'Kunde braucht die Teile nicht'
const ACTION = '[data-action-id="salesOrder.cancel"]'

async function setSession(page: Page, language: 'de' | 'en' = 'de', role = 'SALES') {
  await page.addInitScript(
    ({ language: lang, role: activeRole }) => {
      window.localStorage.setItem('acp:ui-language', lang)
      window.localStorage.setItem('e2e-active-role', activeRole)
    },
    { language, role },
  )
}

const confirmedOrder = () => ({
  ...createMockSalesOrder({ id: ORDER_ID, order_number: NUMBER, status: 'CONFIRMED', total_amount: '30.00' }),
  notes: null,
  items: [
    { id: 'line-1', description: 'Bremsscheibe', quantity: '3', unit_price: '10.00', total: '30.00', tax_rate: '20', picked_quantity: '2' },
  ],
})

/** Serves one confirmed order that becomes cancelled on POST /cancel; `reject` answers it with that code. */
async function mockOrder(page: Page, options: { reject?: string } = {}) {
  let order: Record<string, unknown> = confirmedOrder()
  const cancels: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    await route.fulfill({ json: order })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/cancel`), async (route) => {
    cancels.push(route.request().postDataJSON())
    if (options.reject) {
      order = { ...confirmedOrder(), invoice: { id: 'inv-1', invoice_number: null, draft_number: 'RE-D-7', status: 'DRAFT' } }
      await route.fulfill({ status: 400, json: { statusCode: 400, code: options.reject, message: 'Order already has an invoice' } })
      return
    }
    order = {
      ...confirmedOrder(),
      status: 'CANCELLED',
      cancel_reason: REASON,
      cancelled_at: new Date().toISOString(),
      items: confirmedOrder().items.map((item) => ({ ...item, picked_quantity: '0' })),
    }
    await route.fulfill({ json: order })
  })
  return cancels
}

test.beforeEach(({ page }) => mockSalesOrderSurroundings(page))

const dialogOf = (page: Page) => page.getByTestId('sales-order-cancel-dialog')

for (const { language, sales } of [
  { language: 'de', sales: deSales },
  { language: 'en', sales: enSales },
] as const) {
  test(`WHEN a confirmed order is cancelled with a reason (${language}) THEN it shows cancelled, lines stay, no step is left`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setSession(page, language)
    const cancels = await mockOrder(page)
    await page.goto(`/sales-orders/${ORDER_ID}`)

    const trigger = (await openStatusMenu(page, sales)).locator(ACTION)
    await expect(trigger).toHaveText(sales.orders.detail.cancel.action)
    await expect.poll(async () => Math.round((await trigger.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await trigger.click()

    const dialog = dialogOf(page)
    const submit = dialog.getByRole('button', { name: sales.orders.detail.cancel.submit, exact: true })
    await expect(submit).toBeDisabled()
    await expect(dialog.getByText(sales.orders.detail.cancel.reasonRequired)).toBeVisible()
    await expect.poll(heightOf(submit)).toBeGreaterThanOrEqual(44)
    await testInfo.attach(`sales-order-cancel-dialog-no-reason-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByLabel(sales.orders.detail.cancel.reasonLabel).fill(REASON)
    await submit.click()

    await expect(dialog).toHaveCount(0)
    const card = page.getByTestId('sales-order-cancelled-card')
    await expect(card).toContainText(REASON)
    await expect(page.getByText('Bremsscheibe')).toBeVisible()
    for (const name of [sales.orders.detail.moreActions, sales.orders.detail.changeStatus]) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    for (const id of ['salesOrder.cancel', 'salesOrder.advanceStatus', 'salesOrder.createInvoice', 'salesOrder.releasePicks', 'salesOrder.delete']) {
      await expect(page.locator(`[data-action-id="${id}"]`)).toHaveCount(0)
    }
    expect(cancels).toEqual([{ reason: REASON }])
    expect(await pageOverflow(page)).toBe(0)
    await testInfo.attach(`sales-order-cancelled-${language}-375`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
}

test('WHEN the order got an invoice meanwhile THEN the dialog closes and the invoice shows', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page)
  await mockOrder(page, { reject: 'SALES_ORDER_HAS_INVOICE' })
  await page.goto(`/sales-orders/${ORDER_ID}`)

  await (await openStatusMenu(page)).locator(ACTION).click()
  await dialogOf(page).getByLabel(deSales.orders.detail.cancel.reasonLabel).fill(REASON)
  await dialogOf(page).getByRole('button', { name: deSales.orders.detail.cancel.submit, exact: true }).click()

  const toast = page.locator('[data-sonner-toast]').first()
  await expect(toast).toContainText(deSales.orders.detail.cancel.hasInvoice)
  await expect(dialogOf(page)).toHaveCount(0)
  await expect(page.getByTestId('sales-order-invoice-card')).toBeVisible()
  // The menu keeps the next status, but no longer offers to cancel.
  const menu = await openStatusMenu(page)
  await expect(menu).toBeVisible()
  await expect(menu.locator(ACTION)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('sales-order-cancelled-card')).toHaveCount(0)
  await expect(toast).toHaveCSS('opacity', '1')
  await testInfo.attach('sales-order-cancel-rejected-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a line is invalid THEN cancelling says so in the dialog and sends nothing', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page)
  const cancels = await mockOrder(page)
  await page.goto(`/sales-orders/${ORDER_ID}`)

  await page.locator('#line-0-description').fill('')
  await (await openStatusMenu(page)).locator(ACTION).click()
  await dialogOf(page).getByLabel(deSales.orders.detail.cancel.reasonLabel).fill(REASON)
  await dialogOf(page).getByRole('button', { name: deSales.orders.detail.cancel.submit, exact: true }).click()

  await expect(dialogOf(page).getByRole('alert')).toHaveText(deSales.orders.detail.cancel.linesUnsaved)
  expect(cancels).toEqual([])
  await testInfo.attach('sales-order-cancel-invalid-line-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN Cmd+K runs "Stornieren" on the order THEN the dialog asks for the reason', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page)
  const cancels = await mockOrder(page)
  await page.goto(`/sales-orders/${ORDER_ID}`)

  await expect(page.getByRole('button', { name: deSales.orders.detail.changeStatus, exact: true })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('option').and(page.locator(ACTION)).click()

  await expect(dialogOf(page)).toBeVisible()
  expect(cancels).toEqual([])
  await testInfo.attach('sales-order-cancel-from-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a row is cancelled from the list menu THEN "Offen" drops it and "Storniert" lists it', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page)
  const row = () => createMockSalesOrder({ id: ORDER_ID, order_number: NUMBER, status: 'CONFIRMED' })
  const rows = [row()]
  await mockCursorList(page, {
    path: '/api/sales-orders',
    rows,
    filterRows: (all, params) => {
      const statuses = params.get('status')?.split(',')
      return statuses ? all.filter((order) => statuses.includes(order.status)) : all
    },
  })
  await mockOrder(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/cancel`), async (route) => {
    rows[0] = { ...row(), status: 'CANCELLED' }
    await route.fulfill({ json: rows[0] })
  })

  await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')
  const listRow = page.locator('[data-table-row="true"]').filter({ hasText: NUMBER })
  await listRow.getByRole('button', { name: deCommon.dataTable.rowActions }).click()
  const entry = page.getByRole('menuitem', { name: deSales.orders.detail.cancel.action, exact: true })
  await expect(entry).toBeVisible()
  await testInfo.attach('sales-order-cancel-row-menu-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await entry.click()

  await expect(page).toHaveURL(new RegExp(`/sales-orders/${ORDER_ID}$`))
  await dialogOf(page).getByLabel(deSales.orders.detail.cancel.reasonLabel).fill(REASON)
  await dialogOf(page).getByRole('button', { name: deSales.orders.detail.cancel.submit, exact: true }).click()
  await expect(dialogOf(page)).toHaveCount(0)

  await page.goto('/sales-orders')
  await page.getByTestId('sales-order-quick-filter-open').click()
  await expect(page.getByRole('cell', { name: /Keine Ergebnisse/ })).toBeVisible()
  await expect(listRow).toHaveCount(0)
  await testInfo.attach('sales-order-cancelled-not-open-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByTestId('sales-order-quick-filter-open').click()
  await page.getByTestId('sales-order-quick-filter-CANCELLED').click()
  await expect(listRow).toBeVisible()
  await testInfo.attach('sales-order-cancelled-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the member is in accounting THEN the order offers no cancel action, also not by link', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page, 'de', 'ACCOUNTING')
  const cancels = await mockOrder(page)
  await page.goto(`/sales-orders/${ORDER_ID}?action=salesOrder.cancel`)

  await expect(page.getByText(NUMBER).first()).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/sales-orders/${ORDER_ID}$`))
  for (const name of [deSales.orders.detail.moreActions, deSales.orders.detail.changeStatus]) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
  }
  await expect(page.locator(ACTION)).toHaveCount(0)
  await expect(dialogOf(page)).toHaveCount(0)
  expect(cancels).toEqual([])
  await testInfo.attach('sales-order-cancel-no-action-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
