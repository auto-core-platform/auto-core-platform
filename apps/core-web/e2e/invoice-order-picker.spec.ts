import { expect, test, type Page } from './fixtures/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockCursorList } from './utils/cursor-list-mock'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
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
    await expect.poll(async () => Math.round((await pick.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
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
    await expect.poll(async () => Math.round((await workshopLink.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('invoice-order-picker-empty-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN loading the orders fails THEN the picker shows an error (de, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { copy, dialog } = await openList(page, 'de', [], 500)

    await expect(dialog.getByText(copy.invoices.picker.loadFailed)).toBeVisible()
    await testInfo.attach('invoice-order-picker-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a free invoice is created for a customer THEN it is issued and its PDF downloads (de, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const line = { id: 'line-1', description: 'Stellplatzmiete', quantity: '1', unit_price: '60', tax_rate: '20', line_total: '60' }
    const free = {
      ...draft,
      id: 'inv-free',
      draft_number: 'RE-D-9',
      sales_order_id: 'so-hidden',
      sales_order: { order_number: 'FREE-1', invoice_only: true },
      allowed_tax_rates: [20, 0],
      total_net: '0.00',
      total_tax: '0.00',
      total_gross: '0.00',
    }
    let stored: Record<string, unknown> = free
    await mockScopeContextHandshake(page)
    const { copy, dialog, problems } = await openList(page, 'de', [])
    await mockJson(page, '/api/customers', { data: [customer], meta: { total: 1, page: 1, pageSize: 8, pageCount: 1 } })
    await mockJson(page, '/api/sales/free-invoices', { id: 'inv-free' }, 'POST', 201)
    await mockJson(page, '/api/sales-orders/so-hidden', { id: 'so-hidden', status: 'CONFIRMED', items: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-free'), (route) => {
      if (route.request().method() === 'PATCH') {
        stored = { ...free, items: [line], total_net: '60.00', total_tax: '12.00', total_gross: '72.00' }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stored) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-free/finalize'), (route) => {
      stored = { ...stored, status: 'FINALIZED', invoice_number: 'RE-2026-0009' }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stored) })
    })
    await mockJson(page, '/api/invoices/inv-free/settlement', { invoiceId: 'inv-free', invoiceStatus: 'FINALIZED', rksvMode: 'OFF', payment: null })
    await mockJson(page, '/api/invoices/inv-free/credit-notes', { originalInvoiceId: 'inv-free', coverageStatus: 'NONE', creditedGross: '0.00', remainingGross: '72.00', creditNotes: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-free/pdf'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4' }),
    )

    await dialog.getByRole('button', { name: copy.invoices.free.title }).click()
    const freeDialog = page.getByRole('dialog', { name: copy.invoices.free.title })
    const pick = freeDialog.getByRole('button', { name: 'Anna Pichler' })
    await expect(pick).toBeVisible()
    await expect.poll(async () => Math.round((await pick.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('free-invoice-customer-pick-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    // Third click: "+ Rechnung", "Freie Rechnung", the customer.
    await pick.click()
    await expect(page).toHaveURL(/\/sales\/invoices\/inv-free\/edit/)
    await expect(page.getByRole('heading', { name: draftTitlePattern(copy, 'RE-D-9') })).toBeVisible()
    await expect(page.getByText(/FREE-1/)).toHaveCount(0)

    await page.getByRole('button', { name: deSales.invoiceEditor.lineItemsTable.addLine }).click()
    await page.getByRole('textbox', { name: deSales.invoiceEditor.lineItemsTable.description }).fill('Stellplatzmiete')
    await page.getByRole('button', { name: copy.invoices.draft.finalize }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: deSales.invoiceEditor.finalizeDialog.confirm }).click()

    await expect(page).toHaveURL(/\/sales\/invoices\/inv-free$/)
    const download = page.waitForEvent('download')
    await new RecordPagePOM(page).run('invoice.downloadPdf')
    expect((await download).suggestedFilename()).toBe('invoice_re_2026_0009.pdf')
    await expect(page.getByText(/FREE-1/)).toHaveCount(0)
    await testInfo.attach('free-invoice-issued-pdf-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
})
