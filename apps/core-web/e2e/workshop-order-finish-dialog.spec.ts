import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/**
 * AUT-2026: checking off the last open task finishes the order, so a dialog announces that before anything is sent.
 * The API is mocked; the backend completion and the notification opt-out are covered by the core-api specs.
 */

const ORDER_ID = 'order-aut-2026'
const TASK_PATCH = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1(\\?.*)?$`)
const checkboxName = 'Aufgabe „Batterie testen und erneuern“ als erledigt markieren'

interface E2eLine {
  id: string
  type: 'PART' | 'LABOR'
  itemNo: string
  description: string
  qty: number
  unitPrice: number
  actualHours?: number
  partExecutionStatus?: 'PENDING_PICK' | 'CONSUMED'
  blocksCompletion?: boolean
}
interface E2eTask {
  id: string
  title: string
  done: boolean
  status: 'DONE' | 'IN_PROGRESS'
  lineItems: E2eLine[]
  mechanicNotes: string
  trackedHours?: number
}

type CustomerKind = 'confirmed' | 'unconfirmed' | 'none'

const CUSTOMERS = {
  confirmed: { email: 'kunde@example.test', contact_email_ok: true },
  unconfirmed: { email: 'kunde@example.test', contact_email_ok: false },
  none: { email: null, contact_email_ok: false },
} as const

function buildOrder(options: { clocked?: boolean; withOpenPart?: boolean; lastTaskDone?: boolean; noBillable?: boolean; customer?: CustomerKind } = {}) {
  const tasks: E2eTask[] = [
    {
      id: 'TASK-0',
      title: 'Bremsen prüfen',
      done: true,
      status: 'DONE',
      lineItems: [{ id: 'l-0', type: 'LABOR', itemNo: 'AW-1', description: 'Bremsen prüfen', qty: 1, unitPrice: options.noBillable ? 0 : 90, ...(options.clocked ? {} : { actualHours: 1.5 }) }],
      mechanicNotes: '',
      ...(options.clocked ? { trackedHours: 0.5 } : {}),
    },
    {
      id: 'TASK-1',
      title: 'Batterie testen und erneuern',
      done: options.lastTaskDone ?? false,
      status: options.lastTaskDone ? 'DONE' : 'IN_PROGRESS',
      lineItems: options.withOpenPart
        ? [{ id: 'l-1', type: 'PART', itemNo: 'BAT-12', description: 'Batterie 12 V', qty: 1, unitPrice: 120, partExecutionStatus: 'PENDING_PICK', blocksCompletion: true }]
        : [],
      mechanicNotes: '',
    },
  ]
  const customer = createMockCustomer(CUSTOMERS[options.customer ?? 'confirmed'])
  return { ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0009', status: options.lastTaskDone ? 'COMPLETED' : 'IN_PROGRESS', customer }), tasks }
}

function draftEstimate() {
  return {
    id: 'est-aut-2026',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0004',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions: [
      {
        id: 'v1', version: 1, status: 'DRAFT', sent_at: null, valid_from: null, valid_until: null,
        total_net: '206.10', total_tax: '41.22', total_gross: '247.32', snapshot_sha256: null, legal_text_version: null,
        retain_until: null, legal_hold: false, pdf_generated_at: null, pdf_generation_error: null, approval: null,
      },
    ],
    overrun_warning: null,
    send_enabled: true,
    overrun_threshold_pct: '15.00',
  }
}

async function mockOrder(page: Page, options: { clocked?: boolean; withOpenPart?: boolean; estimate?: boolean; noBillable?: boolean; customer?: CustomerKind; findingText?: string } = {}) {
  const findings = options.findingText
    ? [{ proposal_id: 'p-1', status: 'PENDING', workshop_task_id: 'TASK-1', finding_text: options.findingText, media: [] }]
    : []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: findings }) }),
  )
  // The order reads as finished once the update went out, so a refetch keeps the end state.
  let finished = false
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buildOrder({ ...options, lastTaskDone: finished })) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: options.estimate ? [draftEstimate()] : [] }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
  const patches: Array<Record<string, unknown>> = []
  await page.route(TASK_PATCH, async (route) => {
    patches.push(route.request().postDataJSON() as Record<string, unknown>)
    finished = true
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buildOrder({ ...options, lastTaskDone: true })) })
  })
  return patches
}

/**
 * Page errors, console errors and failed requests of the flow's own endpoints. Unmocked side endpoints of the page
 * answer 502 in this mocked setup and are not part of the flow.
 */
function watchFlowErrors(page: Page) {
  const problems: string[] = []
  const flowUrl = new RegExp(`/api/workshop/orders/${ORDER_ID}(/(tasks|estimates)[^ ]*)?(\\?.*)?$`)
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => {
    if (flowUrl.test(request.url())) problems.push(`requestfailed: ${request.url()}`)
  })
  page.on('response', (response) => {
    if (flowUrl.test(response.url()) && response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('502')) problems.push(`console: ${message.text()}`)
  })
  return problems
}

async function openOrder(page: Page) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('checkbox', { name: checkboxName })).toBeVisible()
}

test.describe('Workshop order: finish announcement (AUT-2026)', () => {
  test('WHEN the last open task is checked THEN a dialog shows Ist-Zeit and the notification option before anything is sent', async ({ page }, testInfo) => {
    const patches = await mockOrder(page)
    const problems = watchFlowErrors(page)
    await openOrder(page)

    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByRole('heading', { name: 'Auftrag WO-2026-0009 fertigmelden?' })).toBeVisible()
    await expect(dialog.getByText('Ist-Zeit', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Bremsen prüfen')).toBeVisible()
    await expect(dialog.getByText('1,50 h').first()).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: /Kunde benachrichtigen/ })).not.toBeChecked()
    await expect(dialog.getByTestId('finish-order-open-items')).toHaveCount(0)
    expect(patches).toHaveLength(0)
    expect(problems).toEqual([])
    await testInfo.attach('aut-2026-finish-dialog-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a mechanic clocked 30 minutes and no hours were entered THEN the dialog shows Ist 0,50 h (AUT-2468)', async ({ page }, testInfo) => {
    await mockOrder(page, { clocked: true })
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByText('Bremsen prüfen')).toBeVisible()
    await expect(dialog.getByText('0,50 h').first()).toBeVisible()
    await expect(dialog.getByText(/Keine Arbeitszeit gestempelt/)).toHaveCount(0)
    await testInfo.attach('aut-2468-ist-from-clocked-time-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the estimate is not approved and a part is open THEN both are listed as open items', async ({ page }, testInfo) => {
    await mockOrder(page, { withOpenPart: true, estimate: true })
    await openOrder(page)

    await page.getByRole('checkbox', { name: checkboxName }).click()

    const items = page.getByRole('alertdialog').getByTestId('finish-order-open-items')
    await expect(items.getByText('KVA KV-2026-0004 nicht freigegeben.')).toBeVisible()
    await expect(page.getByRole('alertdialog').getByTestId('part-blocker-l-1')).toContainText('Batterie 12 V')
    await testInfo.attach('aut-2026-finish-dialog-open-items-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN "Abbrechen" is chosen THEN task and order stay unchanged', async ({ page }, testInfo) => {
    const patches = await mockOrder(page)
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click()

    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: checkboxName })).not.toBeChecked()
    expect(patches).toHaveLength(0)
    await testInfo.attach('aut-2026-finish-cancelled-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const viewport of [{ name: '1280', width: 1280, height: 900 }, { name: '375', width: 375, height: 800 }]) {
    test(`AUT-2654: WHEN the last task is set to Erledigt via the status button THEN it keeps its status until "Fertigmelden" is confirmed (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const patches = await mockOrder(page)
      await openOrder(page)
      const picker = page.getByTestId('task-status-picker-TASK-1')
      await expect(picker).toContainText('In Bearbeitung')
      if (viewport.width === 375) expect((await picker.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expect(picker.getByTestId('picker-chevron')).toBeVisible()

      await picker.click()
      await page.getByRole('option', { name: 'Erledigt' }).click()

      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByRole('heading', { name: 'Auftrag WO-2026-0009 fertigmelden?' })).toBeVisible()
      await expect(picker).toContainText('In Bearbeitung')
      await expect(picker).not.toContainText('Erledigt')
      expect(patches).toHaveLength(0)
      await testInfo.attach(`aut-2654-task-status-before-confirm-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      // The modal covers the task row: capture it with dialog and overlay hidden for the shot only (state is unchanged).
      await testInfo.attach(`aut-2654-task-status-while-dialog-open-de-${viewport.name}`, {
        body: await page.screenshot({ style: '[role="alertdialog"], [data-radix-portal] > div.fixed.inset-0, div.fixed.inset-0[data-state="open"] { display: none !important }' }),
        contentType: 'image/png',
      })
      await expect(dialog).toBeVisible()

      await dialog.getByRole('button', { name: 'Abbrechen' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(picker).toContainText('In Bearbeitung')
      await expect(picker).not.toContainText('Erledigt')
      expect(patches).toHaveLength(0)
      await testInfo.attach(`aut-2654-task-status-cancelled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.reload()
      await expect(picker).toContainText('In Bearbeitung')
    })
  }

  test('WHEN the dialog opens THEN "Kunde benachrichtigen" is not ticked and the confirmed address is visible next to it (AUT-2624)', async ({ page }, testInfo) => {
    await mockOrder(page, { customer: 'confirmed' })
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    const box = dialog.getByRole('checkbox', { name: /Kunde benachrichtigen/ })
    await expect(box).toBeEnabled()
    await expect(box).not.toBeChecked()
    await expect(dialog.getByTestId('finish-order-notify-address')).toHaveText('An kunde@example.test')
    await testInfo.attach('aut-2624-notify-unticked-confirmed-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the customer has no confirmed address THEN "Kunde benachrichtigen" is not ticked and cannot be selected (AUT-2624)', async ({ page }, testInfo) => {
    const patches = await mockOrder(page, { customer: 'unconfirmed' })
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    const box = dialog.getByRole('checkbox', { name: /Kunde benachrichtigen/ })
    await expect(box).toBeDisabled()
    await expect(box).not.toBeChecked()
    await expect(dialog.getByTestId('finish-order-notify-address')).toHaveText('kunde@example.test (nicht bestätigt)')
    await testInfo.attach('aut-2624-notify-disabled-unconfirmed-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: 'Fertigmelden' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).not.toHaveProperty('notifyCustomer')
  })

  test('WHEN "Fertigmelden" is chosen without the box THEN DONE is sent without a notification flag (AUT-2624)', async ({ page }, testInfo) => {
    const patches = await mockOrder(page)
    const problems = watchFlowErrors(page)
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    await page.getByRole('alertdialog').getByRole('button', { name: 'Fertigmelden' }).click()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({ status: 'DONE' })
    expect(patches[0]).not.toHaveProperty('notifyCustomer')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: 'Aufgabe „Batterie testen und erneuern“ als offen markieren' })).toBeChecked()
    expect(problems).toEqual([])
    await testInfo.attach('aut-2624-finish-without-notify-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN "Kunde benachrichtigen" is ticked and "Fertigmelden" chosen THEN DONE is sent with the explicit choice (AUT-2624)', async ({ page }, testInfo) => {
    const patches = await mockOrder(page)
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('checkbox', { name: /Kunde benachrichtigen/ }).click()
    await expect(dialog.getByRole('checkbox', { name: /Kunde benachrichtigen/ })).toBeChecked()
    await testInfo.attach('aut-2624-notify-ticked-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: 'Fertigmelden' }).click()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({ status: 'DONE', notifyCustomer: true })
  })

  test('WHEN the order has no billable item THEN the dialog names it and still lets the advisor finish (AUT-2624)', async ({ page }, testInfo) => {
    const patches = await mockOrder(page, { noBillable: true })
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByTestId('finish-order-open-items')).toContainText('Keine abrechenbaren Positionen (€ 0,00).')
    const confirm = dialog.getByRole('button', { name: 'Fertigmelden' })
    await expect(confirm).toBeEnabled()
    await testInfo.attach('aut-2624-no-billable-hint-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.click()
    await expect.poll(() => patches.length).toBe(1)
  })

  test('WHEN the estimate is not approved THEN one dialog asks the reason inline with focus, and "Grund erforderlich" sits under the locked button (AUT-2624)', async ({ page }, testInfo) => {
    const patches = await mockOrder(page, { estimate: true })
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    const reason = dialog.getByRole('textbox', { name: /Grund/ })
    await expect(reason).toBeFocused()
    await expect(dialog.getByTestId('finish-order-open-items')).toContainText('KVA KV-2026-0004 nicht freigegeben.')
    const confirm = dialog.getByRole('button', { name: 'Fertigmelden' })
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Grund erforderlich')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await testInfo.attach('aut-2624-reason-inline-focused-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })

    await page.keyboard.type('Kunde telefonisch einverstanden')
    await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
    await confirm.click()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({ status: 'DONE', estimateOverrideReason: 'Kunde telefonisch einverstanden' })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })

  test('WHEN the reason is empty or blank THEN "Fertigmelden" stays locked and nothing is sent (AUT-2624)', async ({ page }, testInfo) => {
    const patches = await mockOrder(page, { estimate: true })
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('textbox', { name: /Grund/ }).fill('   ')
    await expect(dialog.getByRole('button', { name: 'Fertigmelden' })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Grund erforderlich')
    expect(patches).toHaveLength(0)
    await testInfo.attach('aut-2624-reason-blank-locked-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test.describe('phone 375x800', () => {
    test.use({ viewport: { width: 375, height: 800 } })

    test('WHEN an order opened from the board is finished without a live connection THEN back on the board it stands under "Fertig" (AUT-3760)', async ({ page }, testInfo) => {
      const patches = await mockOrder(page)
      const problems = watchFlowErrors(page)
      const boardOrder = () => ({
        id: ORDER_ID,
        orderNumber: 'WO-2026-0009',
        status: patches.length > 0 ? 'COMPLETED' : 'IN_PROGRESS',
        customer: null,
        vehicle: { id: 'v-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-1' },
        mechanicId: null,
        bayId: null,
        stagingLocationId: null,
        partsStatus: 'NO_PARTS',
        tasks: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: { mechanics: [], bays: [] } }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) => route.fulfill({ json: { data: [boardOrder()], completed: [] } }))
      // The e2e build opens no realtime socket: this is the board without a live connection.
      await new AutoCorePage(page, 'Werkstattboard').navigate('/workshop/board?view=status')
      const card = page.getByTestId(`workshop-order-card-${ORDER_ID}`)
      await expect(page.getByTestId('board-column-inProgress').getByTestId(`workshop-order-card-${ORDER_ID}`)).toBeVisible()
      await expect(page.getByTestId('board-connection-notice')).toHaveText(/^Stand \d{2}:\d{2}, Verbindung unterbrochen$/, { timeout: 15_000 })

      await card.getByRole('link').first().click()
      await page.getByRole('checkbox', { name: checkboxName }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Fertigmelden' }).click()
      await expect.poll(() => patches.length).toBe(1)
      await page.goBack()

      const done = page.getByTestId('board-column-done')
      await expect(done.getByTestId(`workshop-order-card-${ORDER_ID}`)).toBeVisible()
      await done.scrollIntoViewIfNeeded()
      await expect(page.getByTestId('board-connection-notice')).toBeVisible()
      const noticeRight = async () => {
        const box = await page.getByTestId('board-connection-notice').boundingBox()
        return Math.round((box?.x ?? Number.NaN) + (box?.width ?? Number.NaN))
      }
      await expect.poll(noticeRight).toBeLessThanOrEqual(375)
      expect(problems).toEqual([])
      await testInfo.attach('aut-3760-board-finished-offline-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN finishing a preparation order is refused for a fee line without cost THEN the cost is asked, saved and the order finished (AUT-4682)', async ({ page }, testInfo) => {
      const patches = await mockOrder(page)
      let refused = false
      await page.route(TASK_PATCH, async (route) => {
        if (refused) return route.fallback()
        refused = true
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 409, code: 'WORKSHOP_STOCK_PREP_FEE_COST_MISSING', message: 'refused', params: { lines: 'Lackierung Stoßfänger' } }),
        })
      })
      const saved: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/fee-costs`), async (route) => {
        if (route.request().method() === 'PUT') saved.push(route.request().postDataJSON())
        const lines = route.request().method() === 'PUT' ? [] : [{ lineId: 'l-fee', description: 'Lackierung Stoßfänger' }]
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ lines }) })
      })
      await openOrder(page)
      await page.getByRole('checkbox', { name: checkboxName }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Fertigmelden' }).click()

      const dialog = page.getByRole('dialog', { name: 'Kosten der Gebühren' })
      await dialog.getByLabel('Lackierung Stoßfänger').fill('600')
      await expectNoPageScroll(page)
      expect(await controlsShorterThan44(dialog)).toEqual([])
      await testInfo.attach('aut-4682-fee-cost-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Speichern und abschließen' }).click()

      await expect.poll(() => patches.length).toBe(1)
      expect(saved).toEqual([{ lines: [{ lineId: 'l-fee', cost: 600 }] }])
      await expect(dialog).toHaveCount(0)
    })

    test('WHEN the finish dialog with the inline reason is open THEN it fits, targets are 44 px and the reason has focus (AUT-2624)', async ({ page }, testInfo) => {
      await mockOrder(page, { estimate: true, noBillable: true })
      await openOrder(page)
      await page.getByRole('checkbox', { name: checkboxName }).click()

      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByRole('textbox', { name: /Grund/ })).toBeFocused()
      await expectNoPageScroll(page)
      expect(await controlsShorterThan44(dialog)).toEqual([])
      // The checkbox itself is small; its label is the 44 px target.
      const label = dialog.locator('label').filter({ hasText: 'Kunde benachrichtigen' })
      expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach('aut-2624-finish-dialog-reason-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN an open finding is very long THEN the finish dialog scrolls and both buttons stay reachable (AUT-4464)', async ({ page }, testInfo) => {
      await mockOrder(page, { findingText: 'Hitzeschild am Auspuff lose und klappert bei Fahrt. '.repeat(40) })
      await openOrder(page)
      await page.getByRole('checkbox', { name: checkboxName }).click()

      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByTestId('open-findings-hint')).toContainText('Hitzeschild am Auspuff lose')
      await expectNoPageScroll(page)
      const title = dialog.getByRole('heading', { name: 'Auftrag WO-2026-0009 fertigmelden?' })
      await title.scrollIntoViewIfNeeded()
      await expect(title).toBeInViewport()
      for (const name of ['Abbrechen', 'Fertigmelden']) {
        const button = dialog.getByRole('button', { name })
        await button.scrollIntoViewIfNeeded()
        await expect(button).toBeInViewport({ ratio: 1 })
      }
      await testInfo.attach('aut-4464-finish-dialog-long-finding-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test.describe('touch tablet 768x1024', () => {
    test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true })

    test('WHEN the pointer is coarse THEN the task checkbox hit area is at least 44 px', async ({ page }, testInfo) => {
      await mockOrder(page)
      await openOrder(page)
      const checkbox = page.getByRole('checkbox', { name: checkboxName })
      await checkbox.scrollIntoViewIfNeeded()
      const hitArea = checkbox.locator('xpath=..')

      const hit = (await hitArea.boundingBox())!
      expect(hit.width).toBeGreaterThanOrEqual(44)
      expect(hit.height).toBeGreaterThanOrEqual(44)
      await hitArea.evaluate((element) => {
        element.style.outline = '2px solid #2563eb'
      })
      await testInfo.attach('aut-2026-task-checkbox-touch-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
})
