import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockSalesOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { pageOverflow } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import { mockSalesOrderSurroundings } from './utils/mock-sales-order-surroundings'
import { RecordPagePOM } from './pom/RecordPagePOM'

test.beforeEach(({ page }) => mockSalesOrderSurroundings(page))

const ORDER_ID = 'so-status'
const STEPS = ['DRAFT', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED'] as const
type Status = (typeof STEPS)[number]

async function setSession(page: Page, language: 'de' | 'en', role = 'SALES') {
  await page.addInitScript(
    ({ language: lang, role: activeRole }) => {
      window.localStorage.setItem('acp:ui-language', lang)
      window.localStorage.setItem('e2e-active-role', activeRole)
    },
    { language, role },
  )
}

/** Serves one order whose status follows PATCH calls; `reject` makes the next PATCH fail with a 400. */
async function mockOrder(page: Page, initial: Status, options: { reject?: boolean } = {}) {
  let status: Status = initial
  const patches: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON())
      if (options.reject) {
        await route.fulfill({
          status: 400,
          json: { statusCode: 400, message: `Cannot transition sales order from ${status} to COMPLETED` },
        })
        return
      }
      status = STEPS[STEPS.indexOf(status) + 1]
    }
    await route.fulfill({
      json: { ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-21', status }), notes: null, items: [] },
    })
  })
  return patches
}

for (const { language, sales } of [
  { language: 'de', sales: deSales },
  { language: 'en', sales: enSales },
] as const) {
  test(`WHEN a draft is advanced step by step (${language}) THEN it ends at COMPLETED without a further step`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setSession(page, language)
    const patches = await mockOrder(page, 'DRAFT')
    await page.goto(`/sales-orders/${ORDER_ID}`)

    const steps = [
      { label: sales.orders.detail.advance.confirm, shot: 'confirmed' },
      { label: sales.orders.detail.advance.start, shot: 'in-progress' },
      { label: sales.orders.detail.advance.complete, shot: 'completed' },
    ]
    const recordPage = new RecordPagePOM(page)
    for (const [index, step] of steps.entries()) {
      const entry = await recordPage.step('salesOrder.advanceStatus')
      await expect(entry).toHaveText(step.label)
      await expect(entry).toBeEnabled()
      await expect.poll(async () => Math.round((await entry.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await entry.click()
      await expect.poll(() => patches.length).toBe(index + 1)
      // The refetched order is on screen: the next step is offered, or after the last step none is.
      const next = steps[index + 1]
      await expect(page.getByText(sales.orders.detail.advance.done)).toHaveCount(index + 1)
      if (next) await expect(await recordPage.step('salesOrder.advanceStatus')).toHaveText(next.label)
      else await recordPage.expectNotOffered('salesOrder.advanceStatus')
      await testInfo.attach(`sales-order-status-${step.shot}-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await recordPage.close()
      await expect(page.getByRole('menu')).toHaveCount(0)
    }

    expect(patches).toEqual([{ status: 'CONFIRMED' }, { status: 'IN_PROGRESS' }, { status: 'COMPLETED' }])
    expect(await pageOverflow(page)).toBe(0)
  })
}

test('WHEN "Übergeben" opens at 375px THEN lines, amounts and inputs fit the phone (AUT-4530)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page, 'de')
  const order = {
    ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-21', status: 'CONFIRMED' }),
    notes: null,
    handover_offered: true,
    items: [{ id: 'l1', description: 'Bremsbeläge vorne', quantity: '4', unit_price: '12.50', total: '50.00', tax_rate: '20' }],
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) => route.fulfill({ json: order }))
  await page.goto(`/sales-orders/${ORDER_ID}`)

  const recordPage = new RecordPagePOM(page)
  await expect(recordPage.mainAction).toHaveText(deSales.orders.detail.handOver.action)
  await recordPage.run('salesOrder.handOver')

  const dialog = page.getByTestId('sales-order-hand-over-dialog')
  await expect(dialog.getByRole('list', { name: deSales.orders.detail.handOver.lines })).toContainText('Bremsbeläge vorne')
  await expect(dialog).toContainText('60,00')
  const submit = dialog.getByRole('button', { name: deSales.orders.detail.handOver.submit })
  await expect(submit).toBeEnabled()
  await expect.poll(async () => Math.round((await submit.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await expect.poll(() => pageOverflow(page)).toBe(0)
  await testInfo.attach('sales-order-hand-over-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN "Rückgabe" opens at 375px THEN its fields and the bins fit the phone (AUT-4534)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page, 'de')
  const line = {
    id: 'dl-1',
    sales_order_item_id: 'l1',
    description: 'Bremsbeläge vorne',
    part_number: 'BB-1025-VAL',
    unit: 'pcs',
    quantity: '4.000',
    returned_quantity: '1.000',
    open_quantity: '3.000',
    open_net: '37.50',
    books_stock: true,
  }
  const order = {
    ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-21', status: 'DELIVERED' }),
    notes: null,
    items: [{ id: 'l1', description: 'Bremsbeläge vorne', quantity: '4', unit_price: '12.50', total: '50.00', tax_rate: '20' }],
    delivery: {
      id: 'd-1',
      sales_order_id: ORDER_ID,
      delivery_number: 'LS-2026-000001',
      delivery_date: '2026-11-02',
      picked_up_by: null,
      lines: [line, { ...line, id: 'dl-2', description: 'Bremsscheibe vorne, belüftet', part_number: 'BS-2040-VAL' }],
      returns: [{ id: 'r-1', delivery_line_id: 'dl-1', quantity: '1.000', return_date: '2026-11-04', reason: 'Falsches Teil' }],
      open_net: '75.00',
      open_gross: '90.00',
      return_offered: true,
    },
  }
  const bins = [
    { id: 'wh-1', code: 'WH-VIE-01', name: 'Teilelager', type: 'warehouse', parent_id: null, is_active: true },
    { id: 'bin-1', code: 'WH-VIE-01-A01', name: 'Regal A, Fach 01', type: 'bin', parent_id: 'wh-1', is_active: true },
  ]
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) => route.fulfill({ json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/delivery/return-bins`), (route) => route.fulfill({ json: bins }))
  await page.goto(`/sales-orders/${ORDER_ID}`)

  const texts = deSales.orders.detail.deliveryReturn
  await page.getByTestId('sales-order-delivery').getByRole('button', { name: texts.action }).click()

  const dialog = page.getByTestId('sales-order-delivery-return-dialog')
  await expect(dialog.getByRole('combobox', { name: texts.line })).toContainText('BB-1025-VAL')
  await dialog.getByRole('combobox', { name: texts.bin }).click()
  await page.getByRole('option', { name: /WH-VIE-01-A01/ }).click()
  await dialog.getByRole('textbox', { name: texts.quantity }).fill('1')
  await dialog.getByRole('textbox', { name: texts.reason }).fill('Falsches Teil bestellt')

  const submit = dialog.getByRole('button', { name: texts.submit })
  await expect(submit).toBeEnabled()
  await expect.poll(async () => Math.round((await submit.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await expect.poll(() => pageOverflow(page)).toBe(0)
  await testInfo.attach('sales-order-delivery-return-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the backend rejects the step with 400 THEN a translated error shows and the status stays', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page, 'de')
  await mockOrder(page, 'IN_PROGRESS', { reject: true })
  await page.goto(`/sales-orders/${ORDER_ID}`)

  const recordPage = new RecordPagePOM(page)
  await recordPage.run('salesOrder.advanceStatus')

  const toast = page.locator('[data-sonner-toast]').first()
  await expect(toast).toBeVisible()
  await expect(toast).not.toContainText('Cannot transition')
  const offered = await recordPage.step('salesOrder.advanceStatus')
  await expect(offered).toHaveText(deSales.orders.detail.advance.complete)
  await expect(offered).toBeEnabled()
  await testInfo.attach('sales-order-status-rejected-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN Cmd+K opens on a confirmed order THEN "In Arbeit setzen" runs from the palette', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page, 'de')
  const patches = await mockOrder(page, 'CONFIRMED')
  await page.goto(`/sales-orders/${ORDER_ID}`)

  const recordPage = new RecordPagePOM(page)
  await expect(recordPage.header).toContainText('SO-2026-21')
  await recordPage.expectOffered('salesOrder.advanceStatus')
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('option').and(page.locator('[data-action-id="salesOrder.advanceStatus"]')).click()

  const next = await recordPage.step('salesOrder.advanceStatus')
  await expect(next).toHaveText(deSales.orders.detail.advance.complete)
  await expect(next).toBeEnabled()
  expect(patches).toEqual([{ status: 'IN_PROGRESS' }])
  await testInfo.attach('sales-order-status-from-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the member is in accounting THEN the loaded order offers no status action', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page, 'de', 'ACCOUNTING')
  await mockOrder(page, 'CONFIRMED')
  await page.goto(`/sales-orders/${ORDER_ID}`)

  await expect(page.getByText('SO-2026-21').first()).toBeVisible()
  const recordPage = new RecordPagePOM(page)
  await expect(recordPage.header).toBeVisible()
  await recordPage.expectNotOffered('salesOrder.advanceStatus')
  await recordPage.expectNotOffered('salesOrder.cancel')
  await testInfo.attach('sales-order-status-no-action-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the member is a mechanic THEN the office area, and with it the status action, is closed', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page, 'de', 'TECH')
  await mockOrder(page, 'CONFIRMED')
  await page.goto(`/sales-orders/${ORDER_ID}`)

  await expect(page.getByRole('heading', { name: 'Bürozugang eingeschränkt' })).toBeVisible()
  await expect(page.locator('[data-action-id="salesOrder.advanceStatus"]')).toHaveCount(0)
  await testInfo.attach('sales-order-status-no-action-tech-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a row is advanced from the list menu THEN the list shows the new status', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page, 'de')
  const rows = [createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-21', status: 'CONFIRMED' })]
  const patches: unknown[] = []
  await mockCursorList(page, { path: '/api/sales-orders', rows })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.fulfill({ json: rows[0] })
      return
    }
    patches.push(route.request().postDataJSON())
    rows[0] = { ...rows[0], status: 'IN_PROGRESS' }
    await route.fulfill({ json: rows[0] })
  })

  await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')
  const row = page.locator('[data-table-row="true"]').filter({ hasText: 'SO-2026-21' })
  await expect(row).toContainText('Bestätigt')
  await row.getByRole('button', { name: deCommon.dataTable.rowActions }).click()
  await expect(page.getByRole('menuitem', { name: deSales.orders.detail.advance.confirm, exact: true })).toHaveCount(0)
  await testInfo.attach('sales-order-status-row-menu-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('menuitem', { name: deSales.orders.detail.advance.start, exact: true }).click()

  await expect.poll(() => patches.length).toBe(1)
  await expect(row).toContainText('In Bearbeitung')
  expect(patches).toEqual([{ status: 'IN_PROGRESS' }])
  await testInfo.attach('sales-order-status-list-updated-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN confirming exceeds the credit limit THEN a dialog shows the amounts and asks for a reason', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page, 'de')
  await mockOrder(page, 'DRAFT')
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    await route.fulfill({
      status: 409,
      json: {
        statusCode: 409,
        code: 'CUSTOMER_CREDIT_LIMIT_EXCEEDED',
        message: 'Credit limit exceeded',
        params: { limit: 1500, used: 900, documentAmount: 2000, currency: 'EUR' },
      },
    })
  })
  await page.goto(`/sales-orders/${ORDER_ID}`)

  await new RecordPagePOM(page).run('salesOrder.advanceStatus')

  const dialog = page.getByTestId('credit-limit-dialog')
  await expect(dialog).toContainText('2.000,00')
  const submit = dialog.getByRole('button', { name: deSales.orders.creditLimit.submit })
  await expect(submit).toBeDisabled()
  await expect.poll(async () => Math.round((await submit.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  expect(await pageOverflow(page)).toBe(0)
  await testInfo.attach('sales-order-credit-limit-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
