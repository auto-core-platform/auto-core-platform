import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { checkoutTask, type CheckoutTaskStatus } from './utils/checkout-abrechnung'
import { createMockInvoiceDraft, createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import enErrors from '../../../locales/en/errors.json' with { type: 'json' }

const orderId = 'wo-aut-4051'
const invoiceId = 'inv-aut-4051'
const BILLED = 'Ölservice'
const FORGOTTEN = 'Wischer tauschen'

const draftLine = {
  id: 'item-1',
  workshop_task_line_item_id: 'l-T1',
  is_shop_supplies: false,
  description: BILLED,
  quantity: '1.00',
  unit_price: '50.00',
  tax_rate: '20',
  line_total: '50.00',
}

type MockState = { tasks: Array<{ id: string; title: string; status: CheckoutTaskStatus }>; issued: boolean }

/** An order with a draft invoice; the mock derives the order status from its tasks like the server does. */
async function openCheckoutWithDraft(page: Page, language: 'de' | 'en', options: { forgotten: boolean }) {
  if (language === 'en') {
    await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
  }
  const state: MockState = {
    tasks: [
      { id: 'T1', title: BILLED, status: 'DONE' },
      ...(options.forgotten ? [{ id: 'T2', title: FORGOTTEN, status: 'NOT_STARTED' as const }] : []),
    ],
    issued: false,
  }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const order = () =>
    createMockWorkshopOrder({
      id: orderId,
      order_number: 'WO-2026-4051',
      status: state.issued ? 'INVOICED' : state.tasks.every((t) => t.status === 'DONE') ? 'COMPLETED' : 'IN_PROGRESS',
      invoice: { id: invoiceId },
      // The forgotten task has no positions yet, so the draft still matches the order.
      tasks: state.tasks.map((t) => ({
        ...checkoutTask(t.id, t.title, t.status),
        ...(t.id === 'T2' ? { lineItems: [] } : {}),
      })),
    })
  const route = (path: string, handler: Parameters<Page['route']>[1]) =>
    page.route(AutoCorePage.apiRouteMatcher(path), handler)

  await route(`/api/workshop/orders/${orderId}`, (r) => r.fulfill(json(order())))
  await route(`/api/workshop/orders/${orderId}/estimates`, (r) => r.fulfill(json([])))
  await route(`/api/workshop/orders/${orderId}/tasks/T2`, (r) => {
    state.tasks = state.tasks.filter((t) => t.id !== 'T2')
    return r.fulfill(json(order()))
  })
  await route(`/api/sales/invoices/${invoiceId}`, (r) =>
    r.fulfill(
      json({
        ...createMockInvoiceDraft({ id: invoiceId, items: [draftLine] }),
        sales_order_id: null,
        total_net: '50.00',
        total_tax: '10.00',
        total_gross: '60.00',
        status: state.issued ? 'ISSUED' : 'DRAFT',
      }),
    ),
  )

  const copy = language === 'en' ? enWorkshop : deWorkshop
  await new AutoCorePage(page, copy.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
  await page.getByRole('button', { name: copy.checkout.primaryAction, exact: true }).click()
  return { copy, state, route, json }
}

const noise = /^502: |Failed to load resource/

test.describe('Abrechnung: task added after the draft (AUT-4051)', () => {
  for (const language of ['de', 'en'] as const) {
    test(`WHEN a task is open next to a draft (${language}) THEN issuing is blocked until it is deleted`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: 375, height: 812 })
      const { copy } = await openCheckoutWithDraft(page, language, { forgotten: true })
      const issue = page.getByRole('button', { name: copy.checkoutSummary.issue, exact: true })
      const block = page.getByTestId('checkout-draft-block-reason')

      await expect(block).toContainText(copy.checkoutSummary.issueBlockedOpenTasks_one)
      await expect(block).toContainText(FORGOTTEN)
      await expect(issue).toBeDisabled()
      await expect(issue).toHaveAccessibleDescription(copy.checkoutSummary.issueDisabledOpenTasks)
      expect(await pageOverflow(page)).toBe(0)
      expect(await controlsShorterThan44(block), 'reason controls under 44px').toEqual([])
      await testInfo.attach(`aut-4051-issue-blocked-reason-${language}-375`, {
        body: await block.screenshot(),
        contentType: 'image/png',
      })
      await issue.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-4051-issue-button-disabled-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await block.getByRole('button', { name: copy.checkoutSummary.openTaskLabel.replace('{{task}}', FORGOTTEN) }).click()
      const task = page.locator('[data-workshop-task-id="T2"]')
      await task.getByRole('button', { name: copy.taskList.deleteTask }).click()
      const dialog = page.getByRole('alertdialog')
      await dialog.getByRole('button', { name: copy.orderDetail.deleteTask }).click()
      await expect(task).toHaveCount(0)

      await page.getByRole('button', { name: copy.checkout.primaryAction, exact: true }).click()
      await expect(issue).toBeEnabled()
      await expect(page.getByTestId('checkout-draft-block-reason')).toHaveCount(0)
      await issue.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-4051-issue-enabled-after-delete-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await issue.click()
      await expect(page.getByRole('alertdialog')).toBeVisible()
      expect(errors.filter((e) => !noise.test(e))).toEqual([])
    })
  }

  for (const { language, errorsCopy } of [
    { language: 'de', errorsCopy: deErrors },
    { language: 'en', errorsCopy: enErrors },
  ] as const) {
    test(`WHEN the server refuses issuing a reopened order (${language}) THEN its own text is shown`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const { copy, route, json } = await openCheckoutWithDraft(page, language, { forgotten: false })
      await route(`/api/invoices/${invoiceId}/issue`, (r) =>
        r.fulfill(json({ statusCode: 409, code: 'INVOICE_ISSUE_ORDER_NOT_COMPLETED', message: 'x' }, 409)),
      )
      await page.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button').last().click()
      await expect(page.getByText(errorsCopy.codes.INVOICE_ISSUE_ORDER_NOT_COMPLETED)).toBeVisible()
      // Close the dialog so its overlay does not dim the message.
      await page.getByRole('alertdialog').getByRole('button', { name: language === 'de' ? 'Abbrechen' : 'Cancel', exact: true }).click()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(page.getByText(errorsCopy.codes.INVOICE_ISSUE_ORDER_NOT_COMPLETED)).toBeVisible()
      await testInfo.attach(`aut-4051-issue-server-refusal-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
