import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockCursorList } from './utils/cursor-list-mock'
import { AutoCorePage } from './pom/AutoCorePage'
import { draftTitlePattern } from './utils/invoice-draft'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }

/** AUT-1593: "+ Rechnung" opens an order picker on the list; a pick creates the draft and opens it. */
const customer = { id: 'cust-1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Pichler', block_level: 'NONE' }
const order = (id: string, extra: Record<string, unknown> = {}) => ({
  id: `so-${id}`,
  order_number: `SO-2026-${id}`,
  status: 'COMPLETED',
  customer_id: customer.id,
  customer,
  vehicle: { plate: 'W-123AB', make: 'VW', model: 'Golf' },
  createdAt: '2026-03-01T10:00:00.000Z',
  items: [],
  ...extra,
})
const draft = {
  id: 'inv-new',
  status: 'DRAFT',
  invoice_number: null,
  draft_number: 'RE-D-4',
  sales_order_id: 'so-4',
  customer_id: customer.id,
  customer,
  date: '2026-03-01T00:00:00.000Z',
  due_date: '2026-03-15T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  items: [],
}

async function mockJson(page: Page, path: string, body: unknown, method = 'GET', status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== method) return route.fallback()
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openList(page: Page, locale: 'de' | 'en', orders: unknown[], ordersStatus = 200) {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, locale])
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, '/api/hr/leave/pending', [])
  await mockJson(page, '/api/inventory', { data: [], total: 0 })
  await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' })
  await mockJson(page, '/api/sales-orders', ordersStatus === 200
    ? { data: orders, meta: { total: orders.length, page: 1, pageSize: 20, pageCount: 1 } }
    : { message: 'boom' }, 'GET', ordersStatus)
  await mockJson(page, '/api/sales-orders/so-4/create-invoice', draft, 'POST', 201)
  await mockJson(page, '/api/sales/invoices/inv-new', draft)
  await mockJson(page, '/api/sales-orders/so-4', order('4'))
  const copy = locale === 'de' ? deSales : enSales
  await page.goto('/sales/invoices')
  await page.getByRole('button', { name: copy.invoices.list.newInvoice, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: copy.invoices.picker.title })
  await expect(dialog).toBeVisible()
  return { copy, dialog, problems }
}

test.describe('Invoice order picker (AUT-1593)', () => {
  test('WHEN "+ Rechnung" is clicked and an order picked THEN the draft opens in 3 clicks (de, 1280)', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const { copy, dialog, problems } = await openList(page, 'de', [order('4')])

    await expect(dialog.getByRole('button', { name: /SO-2026-4/ })).toBeVisible()
    await testInfo.attach('invoice-order-picker-list-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: /SO-2026-4/ }).click()
    await expect(page).toHaveURL(/\/sales\/invoices\/inv-new\/edit/)
    await expect(page.getByRole('heading', { name: draftTitlePattern(copy) })).toBeVisible()
    await testInfo.attach('invoice-order-picker-draft-opened-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN the order already has a draft THEN "Entwurf öffnen" opens it (de, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { copy, dialog } = await openList(page, 'de', [order('4', { invoice: { id: 'inv-new', invoice_number: null } })])

    const pick = dialog.getByRole('button', { name: new RegExp(copy.invoices.picker.openDraft) })
    await expect(pick).toBeVisible()
    expect((await pick.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('invoice-order-picker-existing-draft-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await pick.click()
    await expect(page).toHaveURL(/\/sales\/invoices\/inv-new\/edit/)
  })

  test('WHEN no order is billable THEN the empty state and workshop hint show (en, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { copy, dialog } = await openList(page, 'en', [])

    await expect(dialog.getByText(copy.invoices.picker.empty)).toBeVisible()
    const workshopLink = dialog.getByRole('link', { name: copy.invoices.picker.workshopLink })
    await expect(workshopLink).toBeVisible()
    expect((await workshopLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('invoice-order-picker-empty-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN loading the orders fails THEN the picker shows an error (de, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { copy, dialog } = await openList(page, 'de', [], 500)

    await expect(dialog.getByText(copy.invoices.picker.loadFailed)).toBeVisible()
    await testInfo.attach('invoice-order-picker-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
