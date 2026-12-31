import { test, expect, type Page } from '@playwright/test'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { heightOf } from './utils/height-of'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { openLineDetails, setTaskStatus, taskStatusPicker } from './utils/workshop-order-page'

/**
 * AUT-2404 / AUT-2506: a task with open parts cannot be completed. The finish dialog offers no "Fertigmelden" while a
 * part blocks, names each part with its next step (pick, issue, cancel the request), and the order line carries the
 * same actions. The API is mocked; the server gate (409 codes, issue, cancel, audit) is covered by the core-api specs.
 */

const ORDER_ID = 'order-aut-2404'
const TASK_PATCH = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1(\\?.*)?$`)
const ISSUE_POST = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items/l-1/issue$`)
const UNDO_POST = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items/l-1/undo-issue$`)
const CANCEL_POST = /\/api\/workshop\/part-requests\/l-1\/cancel$/

type PartState = 'PENDING_PICK' | 'STAGED' | 'REQUESTED' | 'CONSUMED' | 'CANCELLED'

function partLine(state: PartState) {
  const blocks = state === 'PENDING_PICK' || state === 'STAGED' || state === 'REQUESTED'
  return {
    id: 'l-1',
    type: 'PART' as const,
    itemNo: state === 'REQUESTED' ? '' : 'BP-1014-ZF',
    description: state === 'REQUESTED' ? 'Wischerblatt' : 'Bremsbelag vorne',
    qty: 2,
    unitPrice: 48,
    catalogItemId: state === 'REQUESTED' ? null : 'cat-1',
    partExecutionStatus: state,
    blocksCompletion: blocks,
  }
}

function buildOrder(state: PartState, options: { otherTaskOpen?: boolean; finished?: boolean; line?: Record<string, unknown> } = {}) {
  const tasks = [
    ...(options.otherTaskOpen
      ? [{ id: 'TASK-0', title: 'Ölwechsel', done: false, status: 'IN_PROGRESS' as const, lineItems: [], mechanicNotes: '' }]
      : []),
    {
      id: 'TASK-1',
      title: 'Bremsen vorne',
      done: options.finished ?? false,
      status: options.finished ? ('DONE' as const) : ('IN_PROGRESS' as const),
      lineItems: [{ ...partLine(state), ...options.line }],
      mechanicNotes: '',
    },
  ]
  return { ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0059', status: 'IN_PROGRESS' }), tasks }
}

async function mockOrder(page: Page, start: PartState, options: { otherTaskOpen?: boolean; line?: Record<string, unknown> } = {}) {
  const calls = { patches: [] as unknown[], issues: 0, cancels: 0, undos: 0 }
  let state = start
  let finished = false
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(json(buildOrder(state, { ...options, finished }))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill(json({ data: [] })))
  await page.route(ISSUE_POST, async (route) => {
    calls.issues += 1
    state = 'CONSUMED'
    await route.fulfill(json({ id: 'l-1' }))
  })
  await page.route(UNDO_POST, async (route) => {
    calls.undos += 1
    state = 'STAGED'
    await route.fulfill(json({ id: 'l-1' }))
  })
  await page.route(CANCEL_POST, async (route) => {
    calls.cancels += 1
    state = 'CANCELLED'
    await route.fulfill(json({ id: 'l-1' }))
  })
  await page.route(TASK_PATCH, async (route) => {
    calls.patches.push(route.request().postDataJSON())
    finished = true
    await route.fulfill(json(buildOrder(state, { ...options, finished: true })))
  })
  return calls
}

/** Page errors and failed requests of the flow's own endpoints (unmocked side endpoints answer 502 in this setup). */
function watchFlowErrors(page: Page) {
  const problems: string[] = []
  const flowUrl = new RegExp(`/api/workshop/(orders/${ORDER_ID}(/(tasks|estimates)[^ ]*)?(\\?.*)?$|part-requests)`)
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
  await expect(taskStatusPicker(page)).toBeVisible()
}

/** "Entnehmen" stands in the line itself; the rarer steps of the part stand in its details. */
const issueInLine = (page: Page) => page.locator('[data-line-item-id="l-1"]').getByRole('button', { name: /^Entnehmen:/ })

for (const viewport of [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Workshop order: open parts block completion (AUT-2404, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('WHEN a part is not picked THEN "Fertigmelden" is disabled with the reason below it and a link to picking', async ({ page }, testInfo) => {
      const calls = await mockOrder(page, 'PENDING_PICK')
      const problems = watchFlowErrors(page)
      await openOrder(page)

      await setTaskStatus(page)

      const dialog = page.getByRole('alertdialog')
      const confirm = dialog.getByRole('button', { name: 'Fertigmelden' })
      await expect(confirm).toBeDisabled()
      await expect(dialog.getByTestId('finish-order-blocked-reason')).toHaveText('Erst Teile entnehmen oder Anforderung stornieren.')
      await expect(dialog.getByTestId('part-blocker-l-1')).toContainText('Nicht kommissioniert: BP-1014-ZF Bremsbelag vorne × 2')
      await expect(dialog.getByRole('link', { name: 'Kommissionieren' })).toHaveAttribute('href', '/workshop/pick-list')
      const targetHeight = (await dialog.getByRole('link', { name: 'Kommissionieren' }).boundingBox())!.height
      expect(targetHeight).toBeGreaterThanOrEqual(44)
      // Anti-criterion: the button is never clickable when the server would refuse, so no PATCH goes out.
      await confirm.click({ force: true }).catch(() => undefined)
      expect(calls.patches).toHaveLength(0)
      expect(problems).toEqual([])
      await testInfo.attach(`aut-2404-finish-blocked-pending-pick-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the quantity was raised after staging THEN the order offers issuing the ready pieces and picking the rest', async ({ page }, testInfo) => {
      await mockOrder(page, 'PENDING_PICK', { line: { qty: 3, pickedQty: 2, stagedQty: 2 } })
      const problems = watchFlowErrors(page)
      await openOrder(page)
      await setTaskStatus(page)

      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByTestId('part-blocker-l-1')).toContainText('Teilweise bereit: BP-1014-ZF Bremsbelag vorne × 3')
      await expect(dialog.getByTestId('part-blocker-l-1')).toContainText('2 von 3 bereit')
      await expect(dialog.getByRole('link', { name: 'Kommissionieren' })).toBeVisible()
      const issue = dialog.getByRole('button', { name: /^2 Stk\. entnehmen:/ })
      await expect.poll(heightOf(issue)).toBeGreaterThanOrEqual(44)
      await expect(dialog.getByRole('button', { name: 'Fertigmelden' })).toBeDisabled()
      expect(problems).toEqual([])
      await testInfo.attach(`aut-4106-order-partly-ready-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a staged part is issued from the dialog THEN "Fertigmelden" becomes possible and DONE is sent without a 409', async ({ page }, testInfo) => {
      const calls = await mockOrder(page, 'STAGED')
      const problems = watchFlowErrors(page)
      await openOrder(page)
      await setTaskStatus(page)

      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByTestId('part-blocker-l-1')).toContainText('Bereitgelegt, nicht entnommen')
      await expect(dialog.getByRole('button', { name: 'Fertigmelden' })).toBeDisabled()
      await dialog.getByRole('button', { name: /^Entnehmen:/ }).click()

      await expect(dialog.getByRole('button', { name: 'Fertigmelden' })).toBeEnabled()
      await expect(dialog.getByTestId('part-blocker-list')).toHaveCount(0)
      expect(calls.issues).toBe(1)
      await testInfo.attach(`aut-2404-finish-issued-enabled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: 'Fertigmelden' }).click()
      await expect.poll(() => calls.patches.length).toBe(1)
      expect(calls.patches[0]).toMatchObject({ status: 'DONE' })
      expect(problems).toEqual([])
    })

    test('WHEN an open free-text request is cancelled from the dialog THEN the task can be finished', async ({ page }, testInfo) => {
      const calls = await mockOrder(page, 'REQUESTED')
      const problems = watchFlowErrors(page)
      await openOrder(page)
      await setTaskStatus(page)

      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByTestId('part-blocker-l-1')).toContainText('Anforderung offen: Wischerblatt × 2')
      await expect(dialog.getByRole('button', { name: 'Fertigmelden' })).toBeDisabled()
      await testInfo.attach(`aut-2404-finish-blocked-request-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: /^Anforderung stornieren:/ }).click()

      await expect(dialog.getByRole('button', { name: 'Fertigmelden' })).toBeEnabled()
      expect(calls.cancels).toBe(1)
      expect(problems).toEqual([])
      await testInfo.attach(`aut-2404-finish-request-cancelled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a task that is not the last one has an open part THEN a dialog names it instead of a bare conflict toast', async ({ page }, testInfo) => {
      const calls = await mockOrder(page, 'PENDING_PICK', { otherTaskOpen: true })
      const problems = watchFlowErrors(page)
      await openOrder(page)

      await setTaskStatus(page)

      const dialog = page.getByTestId('task-parts-blocked-dialog')
      await expect(dialog.getByRole('heading', { name: 'Aufgabe nicht abschließbar' })).toBeVisible()
      await expect(dialog.getByTestId('part-blocker-l-1')).toContainText('BP-1014-ZF Bremsbelag vorne × 2')
      await expect(dialog.getByRole('link', { name: 'Kommissionieren' })).toBeVisible()
      await expect(page.getByText('Die Anfrage steht im Konflikt mit dem aktuellen Stand.')).toHaveCount(0)
      expect(calls.patches).toHaveLength(0)
      expect(problems).toEqual([])
      await testInfo.attach(`aut-2404-task-parts-blocked-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

test.describe('Workshop order line: part actions (AUT-2404)', () => {
  test('WHEN a staged part is shown in the order THEN the line offers "Entnehmen" and issuing clears the blocker', async ({ page }, testInfo) => {
    const calls = await mockOrder(page, 'STAGED')
    const problems = watchFlowErrors(page)
    await openOrder(page)
    await page.getByText('Bremsen vorne', { exact: true }).first().click()

    const row = page.getByTestId('part-blocker-l-1')
    await expect(row).toContainText('Bereitgelegt, nicht entnommen')
    await issueInLine(page).click()

    await expect(row).toHaveCount(0)
    await expect(issueInLine(page)).toHaveCount(0)
    expect(calls.issues).toBe(1)
    expect(problems).toEqual([])
    await testInfo.attach('aut-2404-order-line-issued-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a free-text request is open THEN the line offers "Anforderung stornieren"', async ({ page }, testInfo) => {
    const calls = await mockOrder(page, 'REQUESTED')
    const problems = watchFlowErrors(page)
    await openOrder(page)
    await page.getByText('Bremsen vorne', { exact: true }).first().click()

    const row = page.getByTestId('part-blocker-l-1')
    await openLineDetails(page, 'Wischerblatt')
    await expect(row).toContainText('Anforderung offen: Wischerblatt × 2')
    await testInfo.attach('aut-2404-order-line-request-open-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await row.getByRole('button', { name: /^Anforderung stornieren:/ }).click()

    await expect(row).toHaveCount(0)
    expect(calls.cancels).toBe(1)
    expect(problems).toEqual([])
  })
})

for (const viewport of [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Workshop order line: "Entnehmen" can be undone (AUT-2708, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('WHEN "Entnehmen" is triggered THEN the toast offers "Rückgängig" and "Rückgängig" brings the line back as staged', async ({ page }, testInfo) => {
      const calls = await mockOrder(page, 'STAGED')
      const problems = watchFlowErrors(page)
      await openOrder(page)
      await page.getByText('Bremsen vorne', { exact: true }).first().click()

      const row = page.getByTestId('part-blocker-l-1')
      await issueInLine(page).click()

      const undo = page.getByRole('button', { name: 'Rückgängig' })
      await expect(undo).toBeVisible()
      await expect(row).toHaveCount(0)
      expect(calls.issues).toBe(1)
      await testInfo.attach(`aut-2708-issue-toast-undo-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await undo.click()

      await expect(page.getByTestId('part-blocker-l-1')).toContainText('Bereitgelegt, nicht entnommen')
      await expect(issueInLine(page)).toBeVisible()
      expect(calls.undos).toBe(1)
      expect(problems).toEqual([])
      await testInfo.attach(`aut-2708-undo-restored-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the part is on an issued invoice THEN undo is refused and the toast asks for a credit note first', async ({ page }, testInfo) => {
      await mockOrder(page, 'CONSUMED', { line: { consumedQty: 2 } })
      await page.route(UNDO_POST, (route) =>
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED', message: 'This part is on an issued invoice. Create a credit note first.' }),
        }),
      )
      await openOrder(page)
      await page.getByText('Bremsen vorne', { exact: true }).first().click()

      await openLineDetails(page, 'Bremsbelag vorne')
      await page.getByRole('button', { name: /^Entnahme zurücknehmen:/ }).click()

      await expect(page.getByText(deErrors.codes.WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED).first()).toBeVisible()
      // The toast fades in; capture it once it is fully opaque.
      await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
      await testInfo.attach(`aut-4393-undo-refused-billed-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN Tab leaves the search field THEN focus moves on below it, not to "Entnehmen"', async ({ page }, testInfo) => {
      await mockOrder(page, 'STAGED')
      await openOrder(page)
      await page.getByText('Bremsen vorne', { exact: true }).first().click()

      await page.getByRole('combobox', { name: 'Arbeit oder Teilenummer suchen…' }).or(page.getByRole('textbox', { name: 'Arbeit oder Teilenummer suchen…' })).focus()
      await page.keyboard.press('Tab')

      const next = page.locator('button:focus')
      await expect(next).toBeVisible()
      await expect(page.getByRole('button', { name: /^Entnehmen:/ })).not.toBeFocused()
      // Focus must not end up behind the sticky total bar (WCAG 2.4.11).
      await expect
        .poll(() =>
          next.evaluate((el) => {
            const bar = document.querySelector('[data-sticky-bottom-chrome]')
            return !bar || el.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top
          }),
        )
        .toBe(true)
      await testInfo.attach(`aut-2708-tab-leaves-search-field-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

test.describe('Workshop order: stock of a part line (AUT-4057, 375px)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN parts are in stock, reserved and missing THEN each line says which and the missing one offers order and transfer', async ({ page }, testInfo) => {
    const lines = [
      { id: 'l-in', itemNo: 'OF-1025-VAL', description: 'Ölfilter' },
      { id: 'l-res', itemNo: 'WB-1034-BOS', description: 'Wischerblatt' },
      { id: 'l-miss', itemNo: 'AF-1012-HEL', description: 'Luftfilter' },
    ].map((line) => ({ ...partLine('PENDING_PICK'), ...line, qty: 1, catalogItemId: `cat-${line.id}` }))
    const order = buildOrder('PENDING_PICK')
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    await mockOrder(page, 'PENDING_PICK')
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill(json({ ...order, tasks: [{ ...order.tasks[0], lineItems: lines }] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/part-supply`), (route) =>
      route.fulfill(
        json({
          lines: [],
          missingLineIds: ['l-miss'],
          stock: [
            { lineId: 'l-res', state: 'RESERVED', missingQty: 0 },
            { lineId: 'l-miss', state: 'MISSING', missingQty: 1 },
          ],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/cat-l-miss/stock-other-sites'), (route) =>
      route.fulfill(json([{ site_id: 'site-grz', site_code: 'GRZ', site_name: 'Graz', quantity_available: 6 }])),
    )
    const problems = watchFlowErrors(page)
    await openOrder(page)
    const toggle = page.locator('[data-workshop-task-row]').filter({ hasText: 'Bremsen vorne' }).locator('button[aria-expanded]').first()
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()

    const row = (id: string) => page.locator(`[data-line-item-id="${id}"]`)
    await expect(row('l-in')).toContainText('Im Lager')
    await expect(row('l-res')).toContainText('Reserviert')
    await expect(row('l-miss')).toContainText('Fehlt 1')
    await expect(row('l-miss')).toContainText('Graz 6 frei')
    await expect(page.getByTestId('line-shortage')).toHaveCount(1)
    const orderLink = row('l-miss').getByRole('link', { name: 'Fehlteil Luftfilter bestellen' })
    const transfer = row('l-miss').getByRole('button', { name: 'Luftfilter aus Graz umlagern' })
    for (const target of [orderLink, transfer]) {
      await expect.poll(async () => Math.round((await target.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await expect(orderLink).toHaveAttribute('href', `/purchase-orders/shortages?order=${ORDER_ID}`)
    expect(problems).toEqual([])
    await row('l-miss').scrollIntoViewIfNeeded()
    await testInfo.attach('aut-4057-line-stock-states-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
