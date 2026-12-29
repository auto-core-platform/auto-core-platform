import { test, expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'
import { setTaskStatus } from './utils/workshop-order-page'

/**
 * AUT-2023: completing the last task (or drafting the invoice) of an order whose estimate (KVA) was never approved
 * asks first. The API is mocked like the other estimate specs; the backend gate is covered by the core-api specs.
 */

const ORDER_ID = 'order-aut-2023'
const ESTIMATES = `/api/workshop/orders/${ORDER_ID}/estimates`
const TASK_PATCH = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1(\\?.*)?$`)
const DRAFT_INVOICE = /\/api\/invoices\/drafts(\?.*)?$/

function estimateWith(status: 'DRAFT' | 'SENT') {
  return {
    id: 'est-aut-2023',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0004',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions: [
      {
        id: 'v1',
        version: 1,
        status,
        sent_at: status === 'SENT' ? '2026-10-10T08:05:00.000Z' : null,
        valid_from: null,
        valid_until: null,
        total_net: '206.10',
        total_tax: '41.22',
        total_gross: '247.32',
        snapshot_sha256: null,
        legal_text_version: null,
        retain_until: null,
        legal_hold: false,
        pdf_generated_at: null,
        pdf_generation_error: null,
        approval: null,
      },
    ],
    overrun_warning: null,
    send_enabled: true,
    overrun_threshold_pct: '15.00',
  }
}

const NOT_APPROVED_REFUSAL = {
  statusCode: 409,
  code: 'WORKSHOP_ESTIMATE_NOT_APPROVED',
  message: 'The estimate of this order was not approved by the customer.',
  estimateNumber: 'KV-2026-0004',
  estimateStatus: 'DRAFT',
}

async function mockOrder(
  page: Page,
  status: 'IN_PROGRESS' | 'COMPLETED' | 'INVOICED' = 'IN_PROGRESS',
  estimateStatus: 'DRAFT' | 'SENT' = 'DRAFT',
  /** False: the order page does not know the estimate, so only the server refuses (backstop). */
  estimateListed = true,
) {
  const customer = createMockCustomer()
  const order = createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-0009',
    status,
    tasks: [
      {
        id: 'TASK-1',
        title: 'Ölwechsel',
        done: false,
        status: 'IN_PROGRESS',
        // A completed order has a line, else the draft button is locked (AUT-4066).
        lineItems: status === 'IN_PROGRESS' ? [] : [{ id: 'line-oil', type: 'PART', itemNo: 'OF-1', description: 'Ölfilter', qty: 1, unitPrice: 240 }],
        mechanicNotes: '',
      },
    ] as never,
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: estimateListed ? [estimateWith(estimateStatus)] : [] }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(customer) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates/v1'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...estimateWith(estimateStatus).versions[0], estimate_id: 'est-aut-2023' }) })
  })
}

/** Refuses the first DONE update with the not-approved code, accepts the repeat that carries a reason. */
async function mockTaskPatch(page: Page) {
  const bodies: Array<Record<string, unknown>> = []
  await page.route(TASK_PATCH, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    bodies.push(body)
    if (typeof body.estimateOverrideReason === 'string' && body.estimateOverrideReason.length > 0) {
      const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0009', status: 'COMPLETED' })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
      return
    }
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(NOT_APPROVED_REFUSAL) })
  })
  return bodies
}

/**
 * Failed responses of the flow's own endpoints (tasks, invoice drafts, estimates) and the console errors they cause, to
 * prove the gate adds no network error: the server's 409 stays a backstop. Unmocked side endpoints of the page answer
 * 502 in this mocked setup and are not part of the flow.
 */
function watchErrors(page: Page) {
  const problems: string[] = []
  const flowUrl = /\/api\/(workshop\/orders\/[^/]+\/(tasks|estimates)|invoices\/drafts|workshop\/estimates)/
  page.on('response', (response) => {
    if (flowUrl.test(response.url()) && response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  page.on('console', (message) => {
    if (message.type() === 'error' && /\b4\d\d\b/.test(message.text()) && !message.text().includes('502')) {
      problems.push(`console: ${message.text()}`)
    }
  })
  return problems
}

async function openAndCompleteLastTask(page: Page) {
  const corePage = new AutoCorePage(page, 'Order')
  await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
  await setTaskStatus(page)
}

/** The invoice draft asks through the shared warning; the draft request is refused until a reason is sent. */
async function mockDraftInvoice(page: Page) {
  const draftBodies: Array<Record<string, unknown>> = []
  await page.route(DRAFT_INVOICE, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    draftBodies.push(body)
    if (body.estimateOverrideReason) {
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'inv-1', invoice_number: 'RE-D-12', status: 'DRAFT' }) })
      return
    }
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(NOT_APPROVED_REFUSAL) })
  })
  return draftBodies
}

async function openInvoiceDraftWarning(page: Page) {
  const corePage = new AutoCorePage(page, 'Order')
  await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
  await page.getByRole('button', { name: 'Abrechnung', exact: true }).click()
  await page.getByRole('button', { name: 'Rechnungsentwurf anlegen' }).click()
}

test.describe('Workshop order: estimate not approved gate (AUT-2023)', () => {
  test('completing the last task shows exactly one dialog with the KVA hint and the reason inline', async ({ page }, testInfo) => {
    await mockOrder(page)
    const bodies = await mockTaskPatch(page)
    const problems = watchErrors(page)

    await openAndCompleteLastTask(page)

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByTestId('finish-order-open-items')).toContainText('KVA KV-2026-0004 nicht beauftragt.')
    await expect(dialog.getByRole('textbox', { name: /Grund/ })).toBeFocused()
    await expect(dialog.getByRole('button', { name: 'Fertigmelden' })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Grund erforderlich')
    // Never a second dialog in a row: no estimate warning next to or after the finish dialog.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(bodies).toHaveLength(0)
    expect(problems).toEqual([])
    await testInfo.attach('aut-2624-single-finish-dialog-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('proceeding without approval sends the reason with the one finish request', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    await mockOrder(page)
    const bodies = await mockTaskPatch(page)
    const problems = watchErrors(page)

    await openAndCompleteLastTask(page)
    await expect(page.getByRole('alertdialog').getByRole('textbox', { name: /Grund/ })).toBeFocused()
    await page.keyboard.type('Kunde telefonisch einverstanden')
    await testInfo.attach('aut-2624-finish-reason-filled-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('alertdialog').getByRole('button', { name: 'Fertigmelden' }).click()

    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ status: 'DONE', estimateOverrideReason: 'Kunde telefonisch einverstanden' })
    expect(problems).toEqual([])
  })

  test('cancelling the finish dialog leaves the task open and sends nothing', async ({ page }) => {
    await mockOrder(page)
    const bodies = await mockTaskPatch(page)

    await openAndCompleteLastTask(page)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click()

    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(bodies).toHaveLength(0)
  })

  test('the finish dialog shows the reason in English too', async ({ page }, testInfo) => {
    await page.addInitScript(
      ([key]) => window.localStorage.setItem(key, 'en'),
      [UI_LANGUAGE_STORAGE_KEY],
    )
    await mockOrder(page)
    await mockTaskPatch(page)
    const corePage = new AutoCorePage(page, 'Order')
    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    await setTaskStatus(page, 'TASK-1', 'Done')

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByTestId('finish-order-open-items')).toContainText('Estimate KV-2026-0004 not ordered.')
    await expect(dialog.getByRole('textbox', { name: /Reason/ })).toBeFocused()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Reason required')
    await expect(dialog.getByRole('button', { name: 'Mark finished' })).toBeDisabled()
    await testInfo.attach('finish-dialog-not-ordered-en-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('the server refusal stays a backstop: an unknown estimate opens the shared warning once', async ({ page }, testInfo) => {
    await mockOrder(page, 'IN_PROGRESS', 'DRAFT', false)
    const bodies = await mockTaskPatch(page)

    await openAndCompleteLastTask(page)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Fertigmelden' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'KVA KV-2026-0004 nicht beauftragt' })).toBeVisible()
    expect(bodies).toHaveLength(1)
    await testInfo.attach('estimate-gate-server-refusal-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('the warning of the invoice draft shows the status and no "Freigabe erfassen" for a draft', async ({ page }, testInfo) => {
    await mockOrder(page, 'COMPLETED')
    await mockDraftInvoice(page)
    await openInvoiceDraftWarning(page)

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'KVA KV-2026-0004 nicht beauftragt' })).toBeVisible()
    await expect(dialog.getByTestId('estimate-gate-status')).toHaveText('Entwurf – noch nicht gesendet')
    await expect(dialog.getByRole('button', { name: 'Freigabe erfassen' })).toHaveCount(0)
    await testInfo.attach('aut-2023-estimate-gate-dialog-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('a sent estimate offers "Freigabe erfassen", which opens "Entscheidung des Kunden erfassen"', async ({ page }, testInfo) => {
    await mockOrder(page, 'COMPLETED', 'SENT')
    await mockDraftInvoice(page)
    await openInvoiceDraftWarning(page)

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('estimate-gate-status')).toHaveText('Gesendet – Kunde ausstehend')
    await testInfo.attach('aut-2023-estimate-gate-dialog-sent-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: 'Freigabe erfassen' }).click()

    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Entscheidung des Kunden erfassen' })).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Entscheidung' })).toBeFocused()
    await testInfo.attach('aut-2533-record-decision-focus-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('the "Entscheidung" select has focus when "Bestätigung erfassen" opens at 375 px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockOrder(page, 'COMPLETED', 'SENT')
    await mockDraftInvoice(page)
    await openInvoiceDraftWarning(page)
    await page.getByRole('dialog').getByRole('button', { name: 'Freigabe erfassen' }).click()

    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Entscheidung des Kunden erfassen' })).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Entscheidung' })).toBeFocused()
    await testInfo.attach('aut-2533-record-decision-focus-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const [name, width] of [['desktop', 1280], ['375', 375]] as const) {
    test(`"Bestätigung erfassen" has no intro and no hint lines, version and total stand in the title (${name}, AUT-2534)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      await mockOrder(page, 'COMPLETED', 'SENT')
      await mockDraftInvoice(page)
      await openInvoiceDraftWarning(page)
      await page.getByRole('dialog').getByRole('button', { name: 'Freigabe erfassen' }).click()

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: 'Entscheidung des Kunden erfassen' })).toBeVisible()
      await expect(dialog.getByRole('heading', { name: /^Entscheidung des Kunden erfassen · Version \d+ · € \d+,\d{2}$/ })).toBeVisible()
      await expect(dialog.getByText('Der Kunde hat dem Kostenvoranschlag')).toHaveCount(0)
      await expect(dialog.getByText('Muss dem Gesamtbetrag der Version entsprechen.')).toHaveCount(0)
      await expect(dialog.getByText('Leer lassen, wenn die Entscheidung gerade eben gefallen ist.')).toHaveCount(0)
      await testInfo.attach(`aut-2534-record-decision-compact-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('the invoice draft warning focuses the reason, Enter only submits with a reason, then it repeats', { tag: ['@golden-invoice', '@golden-workshop'] }, async ({ page }, testInfo) => {
    await mockOrder(page, 'COMPLETED')
    const draftBodies = await mockDraftInvoice(page)
    await openInvoiceDraftWarning(page)

    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Ohne Freigabe fortfahren' }).click()
    const reason = dialog.getByRole('textbox', { name: /Grund/ })
    await expect(reason).toBeFocused()
    await expect(dialog.getByRole('button', { name: 'Fortfahren' })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Grund erforderlich')
    await testInfo.attach('aut-2624-gate-reason-focused-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    // An empty reason does not submit on Enter.
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()
    expect(draftBodies).toHaveLength(0)

    await page.keyboard.type('Kunde mündlich einverstanden')
    await page.keyboard.press('Enter')

    await expect(dialog).toBeHidden()
    expect(draftBodies).toHaveLength(1)
    expect(draftBodies[0]).toMatchObject({ workshopOrderId: ORDER_ID, estimateOverrideReason: 'Kunde mündlich einverstanden' })
  })

  test('the finish dialog is usable at 375px with 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockOrder(page)
    await mockTaskPatch(page)

    await openAndCompleteLastTask(page)
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByRole('textbox', { name: /Grund/ })).toBeFocused()
    await expectNoPageScroll(page)
    expect(await controlsShorterThan44(dialog)).toEqual([])
    await testInfo.attach('aut-2624-finish-dialog-reason-de-375-gate', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('after invoicing the card says the estimate is no longer sendable', async ({ page }, testInfo) => {
    await mockOrder(page, 'INVOICED')
    const corePage = new AutoCorePage(page, 'Order')
    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)

    const note = page.getByTestId('estimate-order-closed-note')
    await expect(note).toHaveText('Auftrag abgerechnet – KVA nicht mehr versendbar')
    await expect(page.getByRole('button', { name: 'An Kunden senden' })).toHaveCount(0)
    await expect(page.getByTitle('Versand an Kunden derzeit nicht verfügbar')).toHaveCount(0)
    await note.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2023-estimate-card-invoiced-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
