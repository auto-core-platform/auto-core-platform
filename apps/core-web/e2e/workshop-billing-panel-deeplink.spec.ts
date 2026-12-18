import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { trackErrors } from './utils/track-errors'
import { pageOverflow } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-2634: billing panel title by state, stale hint up front, deep-link from the draft page, primary confirm. */
const invoiceId = 'inv-aut-2634'
const orderId = 'wo-aut-2634'
const draftNumber = 'RE-D-2634'

const item = (id: string, description: string, quantity: string, unit: string) => ({
  id: `i-${id}`, workshop_task_line_item_id: id, description, quantity, unit_price: unit,
  line_total: (Number(quantity) * Number(unit)).toFixed(2), tax_rate: '20.00',
})
const draft = {
  id: invoiceId, status: 'DRAFT', invoice_number: null, draft_number: draftNumber, workshop_order_id: orderId,
  sales_order_id: null, tax_mode: 'STANDARD', date: '2026-09-21T00:00:00.000Z', due_date: '2026-10-05T00:00:00.000Z',
  items: [item('line-1', 'Oil Filter', '2', '19.90')],
  customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster', block_level: 'NONE' },
  total_net: '39.80', total_tax: '7.96', total_gross: '47.76',
}

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/** A completed order whose loaner line was added after the draft; the draft page and the order read the same draft. */
async function mockWorld(page: Page, issueCalls: string[], blocked = false) {
  const base = createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-2634', status: 'COMPLETED' })
  const order = {
    ...base,
    customer: { ...base.customer, block_level: blocked ? 'INVOICING' : 'NONE', block_reason: blocked ? 'Offene Posten' : null },
    invoice: { id: invoiceId },
    tasks: base.tasks.map((task, index) =>
      index === 0
        ? { ...task, lineItems: [...task.lineItems, { id: 'line-loaner', type: 'LABOR', itemNo: 'LOAN-1', description: 'Loaner car', qty: 1, unitPrice: 50 }] }
        : task,
    ),
  }
  await mockScopeContextHandshake(page)
  await json(page, '/api/me/sites', [])
  await json(page, '/api/saved-views', [])
  await json(page, `/api/workshop/orders/${orderId}`, order)
  await json(page, `/api/workshop/orders/${orderId}/estimates`, [])
  await json(page, `/api/sales/invoices/${invoiceId}`, draft)
  await json(page, `/api/invoices/${invoiceId}/settlement`, { invoiceId, invoiceStatus: 'DRAFT', rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment: null })
  await json(page, `/api/invoices/${invoiceId}/credit-notes`, {
    originalInvoiceId: invoiceId, coverageStatus: 'NONE', creditedGross: '0.00', remainingGross: '47.76', creditNotes: [],
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/issue`), (route) => {
    issueCalls.push(route.request().method())
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'INVOICE_DRAFT_STALE', message: 'stale' }) })
  })
}

const flowErrors = (page: Page) => {
  const errors = trackErrors(page)
  return () => errors.filter((e) => !/^502: |^409: |Failed to load resource/.test(e))
}

for (const width of [375, 1280]) {
  test.describe(`Billing panel draft state (AUT-2634) at ${width}px`, () => {
    test('WHEN the order changed after the draft THEN the title names the draft and the stale hint shows up front', async ({ page }, testInfo) => {
      const errors = flowErrors(page)
      await page.setViewportSize({ width, height: 812 })
      await mockWorld(page, [])
      await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
      await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()

      await expect(page.getByRole('heading', { level: 3, name: deWorkshop.checkoutSummary.titleDraft.replace('{{number}}', draftNumber) })).toBeVisible()
      await expect(page.getByTestId('checkout-draft-stale')).toHaveText(deWorkshop.checkoutSummary.draftStale)
      const regenerate = page.getByRole('button', { name: deWorkshop.checkoutSummary.regenerateDraft, exact: true })
      await regenerate.scrollIntoViewIfNeeded()
      await expect(regenerate).toBeVisible()
      expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach(`aut-2634-stale-hint-draft-title-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors()).toEqual([])
    })

    test('WHEN the draft page action is chosen THEN the order opens the confirmation with primary confirm and focus on cancel, nothing is issued', async ({ page }, testInfo) => {
      const issueCalls: string[] = []
      const errors = flowErrors(page)
      await page.setViewportSize({ width, height: 812 })
      await mockWorld(page, issueCalls)
      await page.goto(`/sales/invoices/${invoiceId}`)
      await page.getByRole('button', { name: deSales.invoices.detail.issueInOrder }).click()

      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${orderId}`))
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      const confirm = dialog.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true })
      await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused()
      await expect(confirm).not.toHaveClass(/destructive/)
      await expect(confirm).toHaveClass(/bg-primary/)
      // Enter right after opening activates the focused cancel button: no invoice is issued.
      await page.keyboard.press('Enter')
      await expect(dialog).toHaveCount(0)
      expect(issueCalls).toEqual([])
      await page.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()
      await expect(dialog).toBeVisible()
      await testInfo.attach(`aut-2634-deeplink-confirm-primary-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(issueCalls).toEqual([])
      expect(errors()).toEqual([])
    })

    test('WHEN the customer is blocked THEN the deep-link opens no confirmation and issues nothing', async ({ page }, testInfo) => {
      const issueCalls: string[] = []
      await page.setViewportSize({ width, height: 812 })
      await mockWorld(page, issueCalls, true)
      await page.goto(`/sales/invoices/${invoiceId}`)
      await page.getByRole('button', { name: deSales.invoices.detail.issueInOrder }).click()

      await expect(page.getByText(deWorkshop.checkout.toast.issueBlockedByCustomer.replace('{{reason}}', 'Offene Posten')).first()).toBeVisible()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      expect(issueCalls).toEqual([])
      await testInfo.attach(`aut-2634-deeplink-customer-blocked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the draft page opens THEN it sends no issue request', async ({ page }, testInfo) => {
      const issueCalls: string[] = []
      await page.setViewportSize({ width, height: 812 })
      await mockWorld(page, issueCalls)
      await page.goto(`/sales/invoices/${invoiceId}`)
      await expect(page.getByRole('button', { name: deSales.invoices.detail.issueInOrder })).toBeVisible()
      expect(issueCalls).toEqual([])
      await testInfo.attach(`aut-2634-draft-page-no-issue-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
