import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { pageOverflow } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

const invoiceId = '70aa2593-fe13-493b-bb44-632d4fbf8b8c'
const orderId = 'wo-aut-2422'

/** Errors of the checkout flow itself; unrelated side widgets of the mocked page answer 502. */
function flowErrors(page: Page) {
  const errors = trackErrors(page)
  return () => errors.filter((e) => !/^502: |^409: |Failed to load resource/.test(e))
}

type Calls = { issue: string[]; regenerate: string[]; discard: string[] }

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

const originalItem = {
  id: 'i1', workshop_task_line_item_id: 'line-1', description: 'Oil Filter', quantity: '2', unit_price: '19.90',
  line_total: '39.80', tax_rate: '20.00',
}
const loanerItem = {
  id: 'i2', workshop_task_line_item_id: 'line-loaner', description: 'Loaner car', quantity: '1', unit_price: '50.00',
  line_total: '50.00', tax_rate: '20.00',
}

const staleDraft = {
  id: invoiceId,
  status: 'DRAFT',
  invoice_number: null,
  draft_number: 'RE-D-2422',
  workshop_order_id: orderId,
  items: [originalItem],
  customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
  total_net: '39.80',
  total_tax: '7.96',
  total_gross: '47.76',
}

const regeneratedDraft = {
  ...staleDraft,
  items: [originalItem, loanerItem],
  total_net: '89.80',
  total_tax: '17.96',
  total_gross: '107.76',
}

const issuedInvoice = { ...regeneratedDraft, status: 'ISSUED', invoice_number: 'RE-2026-2422' }

/** Stateful mocks: issue is refused until the draft is regenerated; discard removes the order's invoice link. */
async function mockOrderAndStaleDraft(page: Page, calls: Calls) {
  const state = { regenerated: false, discarded: false, issued: false }
  const created = createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-2422', status: 'COMPLETED' })
  // The loaner car line was added after the draft: the order only shows it once the draft is regenerated.
  const withLoaner = {
    ...created,
    tasks: created.tasks.map((task, index) =>
      index === 0
        ? {
            ...task,
            lineItems: [
              ...task.lineItems,
              { id: 'line-loaner', type: 'LABOR', itemNo: 'LOAN-1', description: 'Loaner car', qty: 1, unitPrice: 50 },
            ],
          }
        : task,
    ),
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...(state.regenerated ? withLoaner : created),
        status: state.issued ? 'INVOICED' : created.status,
        invoice: state.discarded ? null : { id: invoiceId },
      }),
    }),
  )
  await json(page, `/api/workshop/orders/${orderId}/estimates`, [])
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${invoiceId}`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(state.issued ? issuedInvoice : state.regenerated ? regeneratedDraft : staleDraft),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/issue`), (route) => {
    calls.issue.push(route.request().method())
    if (state.regenerated) {
      state.issued = true
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(issuedInvoice) })
    }
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'INVOICE_DRAFT_STALE',
        message: 'The order changed after this draft was created. Regenerate the draft.',
      }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/regenerate`), (route) => {
    calls.regenerate.push(route.request().method())
    state.regenerated = true
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(regeneratedDraft) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}`), (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    calls.discard.push('DELETE')
    state.discarded = true
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: invoiceId, discarded: true }) })
  })
}

async function openCheckout(page: Page) {
  await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
  await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()
}

for (const width of [375, 1280]) {
  test.describe(`Stale workshop draft (AUT-2422) at ${width}px`, () => {
    test(`WHEN issuing a stale draft THEN the stale message shows and regenerate is sent`, async ({ page }, testInfo) => {
      const calls: Calls = { issue: [], regenerate: [], discard: [] }
      const errors = flowErrors(page)
      await page.setViewportSize({ width, height: 812 })
      await mockOrderAndStaleDraft(page, calls)
      await openCheckout(page)

      await page.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()

      await expect.poll(() => calls.issue).toEqual(['PATCH'])
      await expect(page.getByText(deErrors.codes.INVOICE_DRAFT_STALE).first()).toBeVisible()
      await page.getByRole('alertdialog').getByRole('button', { name: deCommon.actions.cancel }).click()
      const regenerate = page.getByRole('button', { name: deWorkshop.checkoutSummary.regenerateDraft, exact: true })
      await expect(regenerate).toBeVisible()
      if (width < 768) {
        expect(await pageOverflow(page)).toBe(0)
        for (const name of [deWorkshop.checkoutSummary.regenerateDraft, deWorkshop.checkoutSummary.discardDraft]) {
          const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!
          expect(box.height, `${name} height`).toBeGreaterThanOrEqual(44)
        }
      }
      await testInfo.attach(`aut-2422-stale-draft-refused-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // Let the error toast expire so the success toast is readable in the screenshot.
      await expect(page.getByText(deErrors.codes.INVOICE_DRAFT_STALE)).toHaveCount(0, { timeout: 15000 })
      await page.getByRole('button', { name: deWorkshop.checkoutSummary.expand.replace('{{task}}', 'General Inspection'), exact: true }).click()
      await expect(page.getByText('Loaner car')).toHaveCount(0)
      await regenerate.click()
      await expect.poll(() => calls.regenerate).toEqual(['PATCH'])
      await expect(page.getByText('Loaner car').first()).toBeVisible()
      const regeneratedToast = page.getByText(deWorkshop.checkout.toast.draftRegenerated).first()
      await expect(regeneratedToast).toBeVisible()
      await regeneratedToast.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2422-draft-regenerated-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()
      await expect.poll(() => calls.issue).toEqual(['PATCH', 'PATCH'])
      await expect(page.getByRole('heading', { level: 3, name: deWorkshop.checkoutSummary.titleIssued.replace('{{number}}', 'RE-2026-2422') })).toBeVisible()
      await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.regenerateDraft, exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.discardDraft, exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true })).toHaveCount(0)
      await testInfo.attach(`aut-2422-regenerated-draft-issued-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors()).toEqual([])
    })

    test(`WHEN discarding the draft THEN the delete request is sent`, async ({ page }, testInfo) => {
      const calls: Calls = { issue: [], regenerate: [], discard: [] }
      const errors = flowErrors(page)
      await page.setViewportSize({ width, height: 812 })
      await mockOrderAndStaleDraft(page, calls)
      await openCheckout(page)

      await page.getByRole('button', { name: deWorkshop.checkoutSummary.discardDraft, exact: true }).click()

      await expect.poll(() => calls.discard).toEqual(['DELETE'])
      await expect(page.getByText(deWorkshop.checkout.toast.draftDiscarded).first()).toBeVisible()
      await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.createDraft, exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: deWorkshop.checkoutSummary.discardDraft, exact: true })).toHaveCount(0)
      await testInfo.attach(`aut-2422-draft-discarded-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors()).toEqual([])
    })
  })
}
