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

async function json(page: Page, path: string, body: unknown, status = 200, method?: string) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (method && route.request().method() !== method) return route.fallback()
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function mockOrderAndStaleDraft(page: Page, calls: Calls) {
  const order = {
    ...createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-2422', status: 'COMPLETED' }),
    invoice: { id: invoiceId },
  }
  const draft = {
    id: invoiceId,
    status: 'DRAFT',
    invoice_number: null,
    draft_number: 'RE-D-2422',
    items: [],
    customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
  }
  await json(page, `/api/workshop/orders/${orderId}`, order)
  await json(page, `/api/workshop/orders/${orderId}/estimates`, [])
  await json(page, `/api/sales/invoices/${invoiceId}`, draft)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/issue`), (route) => {
    calls.issue.push(route.request().method())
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
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}`), (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    calls.discard.push('DELETE')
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

      await regenerate.click()
      await expect.poll(() => calls.regenerate).toEqual(['PATCH'])
      await expect(page.getByText(deWorkshop.checkout.toast.draftRegenerated).first()).toBeVisible()
      await testInfo.attach(`aut-2422-draft-regenerated-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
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
      await testInfo.attach(`aut-2422-draft-discarded-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors()).toEqual([])
    })
  })
}
