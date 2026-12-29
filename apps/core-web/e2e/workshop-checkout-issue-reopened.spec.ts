import { test, expect, type Page } from './fixtures/test'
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
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import { expectIssuedInvoice, openBillingFromStatus, openTaskMenu } from './utils/workshop-order-page'

const orderId = 'wo-aut-4051'
const invoiceId = 'inv-aut-4051'
const BILLED = 'Ölservice'
const FORGOTTEN = 'Wischer tauschen'
const SECOND_BILLED = 'Filter tauschen'

/** A second task next to the billed one: added after the draft without positions, or billed on the draft. */
const secondTasks = {
  forgotten: { id: 'T2', title: FORGOTTEN, status: 'NOT_STARTED' as const },
  billed: { id: 'T2', title: SECOND_BILLED, status: 'DONE' as const },
}

type MockState = { tasks: Array<{ id: string; title: string; status: CheckoutTaskStatus }>; issued: boolean }

/** An order with a draft invoice; the mock derives the order status from its tasks like the server does. */
async function openCheckoutWithDraft(page: Page, language: 'de' | 'en', options: { second?: keyof typeof secondTasks } = {}) {
  if (language === 'en') {
    await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
  }
  const state: MockState = {
    tasks: [
      { id: 'T1', title: BILLED, status: 'DONE' },
      ...(options.second ? [secondTasks[options.second]] : []),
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
      ...(state.issued ? { invoices: [{ id: invoiceId, status: 'ISSUED', invoice_number: 'RE-2026-0001' }] } : {}),
      // The forgotten task has no positions yet, so the draft still matches the order.
      tasks: state.tasks.map((t) => ({
        ...checkoutTask(t.id, t.title, t.status),
        ...(t.title === FORGOTTEN ? { lineItems: [] } : {}),
      })),
    })
  const route = (path: string, handler: Parameters<Page['route']>[1]) =>
    page.route(AutoCorePage.apiRouteMatcher(path), handler)

  await route(`/api/workshop/orders/${orderId}`, (r) => r.fulfill(json(order())))
  await route(`/api/workshop/orders/${orderId}/estimates`, (r) => r.fulfill(json({ data: [] })))
  await route(`/api/workshop/orders/${orderId}/check-in`, (r) => r.fulfill(json(null)))
  await route(`/api/workshop/orders/${orderId}/warranty-claims`, (r) => r.fulfill(json({ data: [] })))
  await route(`/api/vehicles/${order().vehicle.id}`, (r) => r.fulfill(json(order().vehicle)))
  await route(`/api/workshop/orders/${orderId}/tasks/T2`, (r) => {
    state.tasks = state.tasks.filter((t) => t.id !== 'T2')
    return r.fulfill(json(order()))
  })
  const billed = state.tasks.filter((t) => t.title !== FORGOTTEN)
  const invoice = () => ({
    ...createMockInvoiceDraft({
      id: invoiceId,
      // The draft keeps its lines; the line of a deleted task loses its link, as on the server.
      items: billed.map((task) => ({
        id: `item-${task.id}`,
        workshop_task_line_item_id: state.tasks.some((t) => t.id === task.id) ? `l-${task.id}` : null,
        is_shop_supplies: false,
        description: task.title,
        quantity: '1.00',
        unit_price: '50.00',
        tax_rate: '20',
        line_total: '50.00',
      })),
    }),
    sales_order_id: null,
    workshop_order_id: orderId,
    total_net: `${billed.length * 50}.00`,
    total_tax: `${billed.length * 10}.00`,
    total_gross: `${billed.length * 60}.00`,
    status: state.issued ? 'ISSUED' : 'DRAFT',
    invoice_number: state.issued ? 'RE-2026-0001' : null,
  })
  await route(`/api/sales/invoices/${invoiceId}`, (r) => r.fulfill(json(invoice())))

  const copy = language === 'en' ? enWorkshop : deWorkshop
  await new AutoCorePage(page, copy.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
  // With a task still open the main action is "Fertigmelden": the billing then opens from the status.
  if (options.second === 'forgotten') await openBillingFromStatus(page, copy.statusMenu.billing)
  else await page.getByRole('button', { name: copy.checkout.primaryAction, exact: true }).click()
  return { copy, state, route, json, invoice }
}

const noise = /^502: |Failed to load resource/

test.describe('Abrechnung: task added after the draft (AUT-4051)', () => {
  for (const language of ['de', 'en'] as const) {
    test(`WHEN a task is open next to a draft (${language}) THEN issuing is blocked until it is deleted`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: 375, height: 812 })
      const { copy, state, route, json, invoice } = await openCheckoutWithDraft(page, language, { second: 'forgotten' })
      await route(`/api/invoices/${invoiceId}/issue`, (r) => {
        state.issued = true
        return r.fulfill(json(invoice()))
      })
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
      await (await openTaskMenu(page, FORGOTTEN, copy.taskList.taskMenu)).getByRole('menuitem', { name: copy.taskList.deleteTask }).click()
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
      await page.getByRole('alertdialog').getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
      await expectIssuedInvoice(page, { id: invoiceId, number: 'RE-2026-0001' }, copy)

      // Issued: the task can no longer be deleted.
      const billedTask = page.locator('[data-workshop-task-id="T1"]')
      await billedTask.getByText(BILLED, { exact: true }).click()
      await expect(billedTask.getByRole('button', { expanded: true })).toBeVisible()
      await expect(page.getByRole('button', { name: copy.taskList.taskMenu.replace('{{title}}', BILLED) })).toHaveCount(0)
      await billedTask.evaluate((row) => row.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`aut-4051-no-delete-issued-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors.filter((e) => !noise.test(e))).toEqual([])
    })
  }

  for (const language of ['de', 'en'] as const) {
    test(`WHEN a billed task is deleted under a draft (${language}) THEN the draft shows as stale`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const { copy, route, json, state } = await openCheckoutWithDraft(page, language, { second: 'billed' })
      await expect(page.getByTestId('checkout-draft-stale')).toHaveCount(0)
      await route(`/api/workshop/orders/${orderId}/tasks/T2`, (r) => {
        state.tasks = state.tasks.filter((t) => t.id !== 'T2')
        return r.fulfill(json({}))
      })

      await page.getByRole('button', { name: copy.checkout.close, exact: true }).click()
      const task = page.locator('[data-workshop-task-id="T2"]')
      await task.getByText(SECOND_BILLED, { exact: true }).click()
      await (await openTaskMenu(page, SECOND_BILLED, copy.taskList.taskMenu)).getByRole('menuitem', { name: copy.taskList.deleteTask }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: copy.orderDetail.deleteTask }).click()
      await expect(task).toHaveCount(0)

      // Load the draft again: its line for the deleted task now has no order line.
      await page.reload()
      await page.getByRole('button', { name: copy.checkout.primaryAction, exact: true }).click()
      const stale = page.getByTestId('checkout-draft-stale')
      await expect(stale).toHaveText(copy.checkoutSummary.draftStale)
      await stale.evaluate((note) => note.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`aut-4051-draft-stale-after-delete-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  for (const { language, errorsCopy, commonCopy } of [
    { language: 'de', errorsCopy: deErrors, commonCopy: deCommon },
    { language: 'en', errorsCopy: enErrors, commonCopy: enCommon },
  ] as const) {
    test(`WHEN the server refuses issuing a reopened order (${language}) THEN its own text is shown`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const { copy, route, json } = await openCheckoutWithDraft(page, language)
      await route(`/api/invoices/${invoiceId}/issue`, (r) =>
        r.fulfill(json({ statusCode: 409, code: 'INVOICE_ISSUE_ORDER_NOT_COMPLETED', message: 'x' }, 409)),
      )
      await page.getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: copy.checkoutSummary.issue, exact: true }).click()
      await expect(page.getByText(errorsCopy.codes.INVOICE_ISSUE_ORDER_NOT_COMPLETED)).toBeVisible()
      // Close the dialog so its overlay does not dim the message.
      await page.getByRole('alertdialog').getByRole('button', { name: commonCopy.actions.cancel, exact: true }).click()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(page.getByText(errorsCopy.codes.INVOICE_ISSUE_ORDER_NOT_COMPLETED)).toBeVisible()
      await testInfo.attach(`aut-4051-issue-server-refusal-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
