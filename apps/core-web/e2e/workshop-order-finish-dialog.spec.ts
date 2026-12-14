import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'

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
}

function buildOrder(options: { withOpenPart?: boolean; lastTaskDone?: boolean } = {}) {
  const tasks: E2eTask[] = [
    {
      id: 'TASK-0',
      title: 'Bremsen prüfen',
      done: true,
      status: 'DONE',
      lineItems: [{ id: 'l-0', type: 'LABOR', itemNo: 'AW-1', description: 'Bremsen prüfen', qty: 1, unitPrice: 90, actualHours: 1.5 }],
      mechanicNotes: '',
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
  return { ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0009', status: options.lastTaskDone ? 'COMPLETED' : 'IN_PROGRESS' }), tasks }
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

async function mockOrder(page: Page, options: { withOpenPart?: boolean; estimate?: boolean } = {}) {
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
    await expect(dialog.getByRole('checkbox', { name: 'Kunde benachrichtigen' })).toBeChecked()
    await expect(dialog.getByTestId('finish-order-open-items')).toHaveCount(0)
    expect(patches).toHaveLength(0)
    expect(problems).toEqual([])
    await testInfo.attach('aut-2026-finish-dialog-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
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

  test('WHEN "Kunde benachrichtigen" is switched off and "Fertigmelden" chosen THEN DONE is sent without the notification', async ({ page }, testInfo) => {
    const patches = await mockOrder(page)
    const problems = watchFlowErrors(page)
    await openOrder(page)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('checkbox', { name: 'Kunde benachrichtigen' }).click()
    await dialog.getByRole('button', { name: 'Fertigmelden' }).click()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({ status: 'DONE', notifyCustomer: false })
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: 'Aufgabe „Batterie testen und erneuern“ als offen markieren' })).toBeChecked()
    expect(problems).toEqual([])
    await testInfo.attach('aut-2026-finish-confirmed-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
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
