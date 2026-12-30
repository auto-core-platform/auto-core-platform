import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { draftTitlePattern, openInvoiceDraft } from './utils/invoice-draft'
import { heightOf } from './utils/height-of'
import { createMockInvoiceDraft } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { trackErrors } from './utils/track-errors'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-3316: a sales order draft can be discarded; the order is free for a new one. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** Answers `DELETE /api/invoices/:id` and records the calls. */
async function mockDiscard(page: Page, invoiceId: string, status = 200) {
  const calls: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}`), (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    calls.push(route.request().url())
    return route.fulfill(json(status === 200 ? { id: invoiceId, discarded: true } : { message: 'Invoice was already transitioned', code: 'HTTP_409' }, status))
  })
  return calls
}

async function confirmDiscard(page: Page, copy: typeof deSales) {
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(copy.invoices.draft.discardDescription)
  await dialog.getByRole('button', { name: copy.invoices.draft.discard }).click()
}

for (const locale of ['de', 'en'] as const) {
  test(`WHEN a sales draft is discarded (${locale}, 375px) THEN the order is free and gets a new draft`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const draft = createMockInvoiceDraft({ id: 'inv-draft-3316' })
    const next = createMockInvoiceDraft({ id: 'inv-draft-3316-new', draft_number: 'RE-D-2' })
    const order = { id: draft.sales_order_id, order_number: 'SO-2026-3', status: 'DRAFT', customer_id: draft.customer_id, customer: draft.customer, total_amount: '181', items: [{ id: 'so-line-1', description: 'Arbeitszeit', quantity: '1', unit_price: '80', tax_rate: '20', total: '80' }], createdAt: draft.date, updatedAt: draft.date }
    const { copy, problems } = await openInvoiceDraft(page, locale, draft, undefined, order.order_number)
    const calls = await mockDiscard(page, draft.id)
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), (route) => route.fulfill(json({ data: [], total: 0 })))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) => route.fulfill(json(order)))
    // AUT-3376: the order page offers the customer's vehicles.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${order.customer_id}`), (route) => route.fulfill(json(order.customer)))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}/create-invoice`), (route) => route.fulfill(json(next, 201)))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${next.id}`), (route) => route.fulfill(json(next)))

    const recordPage = new RecordPagePOM(page)
    const discard = await recordPage.step('invoice.discardDraft')
    await expect(discard).toHaveText(copy.invoices.draft.discard)
    await expect(discard).toHaveClass(/text-destructive/)
    await expect(page.getByRole('menuitem').last()).toHaveAttribute('data-action-id', 'invoice.discardDraft')
    await expect.poll(heightOf(discard)).toBeGreaterThanOrEqual(44)
    await discard.click()
    await testInfo.attach(`invoice-draft-discard-confirm-${locale}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    await confirmDiscard(page, copy)

    await expect(page).toHaveURL(new RegExp(`/sales-orders/${order.id}$`))
    await expect(page.getByText(copy.invoices.draft.discarded)).toBeVisible()
    expect(calls).toHaveLength(1)
    const createInvoice = await recordPage.step('salesOrder.createInvoice')
    await expect(createInvoice).toBeEnabled()
    await testInfo.attach(`invoice-draft-discard-order-free-${locale}-375`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    await createInvoice.click()
    await page.getByRole('alertdialog').getByRole('button', { name: copy.orders.detail.createInvoice }).click()

    await expect(page.getByRole('heading', { name: draftTitlePattern(next.draft_number) })).toBeVisible()
    expect(problems).toEqual([])
    await testInfo.attach(`invoice-draft-discard-new-draft-${locale}-375`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN the discard fails THEN the draft stays open with an error', async ({ page }, testInfo) => {
  const draft = createMockInvoiceDraft({ id: 'inv-draft-3316-error' })
  await openInvoiceDraft(page, 'de', draft)
  const calls = await mockDiscard(page, draft.id, 409)

  await new RecordPagePOM(page).run('invoice.discardDraft')
  await confirmDiscard(page, deSales)

  await expect.poll(() => calls.length).toBe(1)
  await expect(page.getByText(deErrors.codes.HTTP_409)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/sales/invoices/${draft.id}/edit$`))
  await testInfo.attach('invoice-draft-discard-error-de', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
})

test('WHEN a draft is open THEN Cmd+K offers the discard', async ({ page }, testInfo) => {
  const draft = createMockInvoiceDraft({ id: 'inv-draft-3316-palette' })
  const { copy, problems } = await openInvoiceDraft(page, 'de', draft)
  const calls = await mockDiscard(page, draft.id)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json([])))

  await page.keyboard.press('ControlOrMeta+k')
  const option = page.getByRole('option', { name: new RegExp(copy.invoices.draft.discard) })
  await option.scrollIntoViewIfNeeded()
  await expect(option).toBeInViewport()
  await testInfo.attach('invoice-draft-discard-palette-de', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

  await option.click()
  await confirmDiscard(page, deSales)

  await expect.poll(() => calls.length).toBe(1)
  expect(problems).toEqual([])
})

test('WHEN a sales draft row menu is used in the list THEN the draft is discarded without leaving the list', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const draft = createMockInvoiceDraft({ id: 'inv-draft-3316-row' })
  await page.addInitScript(([key]) => localStorage.setItem(key, 'de'), [UI_LANGUAGE_STORAGE_KEY])
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await mockCursorList(page, { path: '/api/sales/invoices', rows: [draft] })
  const calls = await mockDiscard(page, draft.id)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${draft.id}`), (route) => route.fulfill(json(draft)))
  await page.goto('/sales/invoices')

  const row = page.locator('[data-table-row="true"]').filter({ hasText: draft.draft_number })
  await row.getByRole('button', { name: deCommon.dataTable.rowActions }).click()
  await page.getByRole('menuitem', { name: deSales.invoices.draft.discard }).click()
  await testInfo.attach('invoice-list-discard-confirm-de', { body: await page.screenshot(), contentType: 'image/png' })
  await confirmDiscard(page, deSales)

  await expect(page.getByText(deSales.invoices.draft.discarded)).toBeVisible()
  await expect(page).toHaveURL(/\/sales\/invoices(\?|$)/)
  expect(calls).toHaveLength(1)
  expect(errors).toEqual([])
})

test('WHEN ACCOUNTING opens a draft THEN there is no discard', async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
  const { problems } = await openInvoiceDraft(page, 'de', createMockInvoiceDraft({ id: 'inv-draft-3316-read' }))

  await new RecordPagePOM(page).expectOnlyOffered(['invoice.preview'])
  expect(problems).toEqual([])
  await testInfo.attach('invoice-draft-discard-accounting-hidden-de', { body: await page.screenshot(), contentType: 'image/png' })
})
