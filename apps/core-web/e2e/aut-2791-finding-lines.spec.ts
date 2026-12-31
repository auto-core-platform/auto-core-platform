import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ORDER_ID as SUPERVISION_ORDER_ID, agentProposal, openSupervision } from './helpers/agent-proposals'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockJson, mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'
import { openOrderNotices } from './utils/workshop-order-page'
import { trackErrors } from './utils/track-errors'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { expectNoPageScroll } from './utils/phone-layout'

// The controls are measured for touch, also on a tablet as wide as a desktop.
test.use({ hasTouch: true })

/** AUT-2791: the proposed lines of a mechanic finding show on the supervision card and on the order, and one click adds them. */
const ORDER_ID = 'order-finding-lines'
const TASK_ID = 'task-finding-lines'
const NEW_TASK_ID = 'task-from-finding'
const FINDING = 'Radlager hinten links hat Spiel'
const LINES = [
  { type: 'PART', item_no: 'RL-1', description: 'Radlager', quantity: 1, unit_price_cents: 8900 },
  { type: 'LABOR', item_no: 'AW-1', description: 'Radlager Einbau', quantity: 1.5, unit_price_cents: 12800 },
]
const copy = deWorkshop.mechanicFinding.lines
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

test('WHEN the advisor opens the finding on the supervision card THEN both lines with quantity, price and 281,00 net show, and approving is said not to add them', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackErrors(page)
  const proposal = {
    ...agentProposal('finding-lines', {
      actionType: 'workshop_order.mechanic_finding',
      payload: {
        workshop_order_id: SUPERVISION_ORDER_ID,
        workshop_task_id: 'task-1',
        finding: { text: FINDING, media: [], proposed_line_items: LINES },
      },
    }),
  }
  await openSupervision(page, [proposal])

  const lines = page.getByTestId('finding-lines-finding-lines')
  await expect(page.getByTestId('finding-evidence-finding-lines')).toContainText(FINDING)
  await expect(lines).toContainText('Radlager')
  await expect(lines).toContainText('1,5 × Radlager Einbau')
  await expect(lines).toContainText('281,00')
  await expect(page.getByTestId('proposal-card-finding-lines')).not.toContainText('proposed_line_items')
  await lines.getByRole('button', { name: deWorkshop.mechanicFinding.lines.hintLabel }).click()
  await expect(page.getByText(copy.approveNote)).toBeVisible()
  await expectNoPageScroll(page)
  await expect(lines).toContainText('281,00')
  await lines.scrollIntoViewIfNeeded()
  await testInfo.attach('finding-lines-card-de-375', { body: await page.getByTestId('proposal-card-finding-lines').screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

type Scenario = { patchStatus?: number; adopted?: boolean; blockingPart?: boolean; open?: boolean; textOnly?: boolean; viewport: { width: number; height: number } }

async function openOrder(page: Page, { patchStatus = 200, adopted = false, blockingPart = false, open = false, textOnly = false }: Scenario) {
  let status = open ? 'PENDING' : 'APPROVED'
  const existing = {
    id: 'line-existing',
    type: 'PART',
    itemNo: 'OEL',
    description: 'Motoröl',
    qty: 4,
    unitPrice: 9.5,
    ...(blockingPart ? { catalogItemId: 'cat-1', partExecutionStatus: 'STAGED', blocksCompletion: true } : {}),
  }
  let lineItems: unknown[] = adopted
    ? [existing, ...LINES.map((l, i) => ({ id: `a${i}`, type: l.type, itemNo: l.item_no, description: l.description, qty: l.quantity, unitPrice: l.unit_price_cents / 100 }))]
    : [existing]
  // Accepting a finding without lines creates its task (AUT-4825).
  const hasNewTask = () => textOnly && status === 'EXECUTED'
  const tasks = () => [
    { id: TASK_ID, title: 'Fahrwerk prüfen', done: false, status: 'IN_PROGRESS', lineItemsVersion: 3, lineItems, mechanicNotes: '' },
    ...(hasNewTask() ? [{ id: NEW_TASK_ID, title: FINDING, done: false, status: 'NOT_STARTED', lineItemsVersion: 1, lineItems: [], mechanicNotes: '' }] : []),
  ]
  await mockWorkshopOrderDetail(page, { id: ORDER_ID, orderNumber: 'WO-2026-0071', status: 'IN_PROGRESS', tasks: tasks() })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(json({ ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0071', status: 'IN_PROGRESS', tasks: tasks() }), callback_phone: '+43 660 1234567' })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/p-lines/approve'), (route) => {
    status = 'EXECUTED'
    return route.fulfill(json({ id: 'p-lines', status, preview_json: hasNewTask() ? { created_task_id: NEW_TASK_ID } : null }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/p-lines/reject'), (route) => {
    status = 'REJECTED'
    return route.fulfill(json({ id: 'p-lines', status }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) =>
    route.fulfill(
      json({
        data: (status === 'REJECTED' ? [] : [null]).map(() => ({
            proposal_id: 'p-lines',
            trace_id: 't1',
            status,
            mechanic_name: 'Lukas Hofer',
            workshop_task_id: TASK_ID,
            finding_text: FINDING,
            summary: null,
            media: [],
            proposed_line_items: textOnly ? [] : LINES.map((l) => ({ ...l, labor_operation_id: null })),
            created_task_id: hasNewTask() ? NEW_TASK_ID : null,
            created_at: '2026-10-04T08:42:00.000Z',
        })),
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`), (route) => route.fulfill(json({ data: [] })))
  const patches: Array<{ expectedLineItemsVersion: number; items: Array<Record<string, unknown>> }> = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/${TASK_ID}/line-items`), (route) => {
    patches.push(route.request().postDataJSON())
    if (patchStatus !== 200) return route.fulfill(json({ message: 'Line items changed' }, patchStatus))
    lineItems = [
      existing,
      ...LINES.map((l, i) => ({ id: `a${i}`, type: l.type, itemNo: l.item_no, description: l.description, qty: l.quantity, unitPrice: l.unit_price_cents / 100 })),
    ]
    return route.fulfill(json(createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0071', status: 'IN_PROGRESS', tasks: tasks() })))
  })
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  return patches
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 900 },
]) {
  test(`WHEN the advisor adopts the finding lines on the order THEN one save adds both lines to the existing ones and the button says they are in (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const errors = trackErrors(page)
    const patches = await openOrder(page, { viewport })

    const panel = page.getByTestId('mechanic-finding-lines-p-lines')
    await expect(panel).toContainText('281,00')
    await expect(panel).toContainText('1,5 × Radlager Einbau')
    const button = page.getByTestId('finding-adopt-p-lines')
    await expect(button).toHaveText(copy.adoptAction)
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await page.getByTestId('mechanic-finding-p-lines').scrollIntoViewIfNeeded()
    await testInfo.attach(`finding-adopt-ready-de-${viewport.name}`, { body: await page.getByTestId('mechanic-finding-p-lines').screenshot(), contentType: 'image/png' })

    await button.click()
    await expect(button).toBeDisabled()
    await expect(page.getByTestId('mechanic-finding-p-lines').getByTestId('disabled-reason')).toHaveText(copy.alreadyAdopted)
    expect(patches).toHaveLength(1)
    expect(patches[0].expectedLineItemsVersion).toBe(3)
    expect(patches[0].items.map((item) => item.itemNo)).toEqual(['OEL', 'RL-1', 'AW-1'])
    expect(patches[0].items[2]).toMatchObject({ qty: 1.5, unitPrice: 128, type: 'LABOR' })
    await page.getByTestId('mechanic-finding-p-lines').scrollIntoViewIfNeeded()
    await testInfo.attach(`finding-adopt-done-de-${viewport.name}`, { body: await page.getByTestId('mechanic-finding-p-lines').screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('WHEN the lines are already on the task THEN the button is disabled with its reason and nothing is sent', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const patches = await openOrder(page, { adopted: true, viewport: { width: 375, height: 812 } })
  await expect(page.getByTestId('finding-adopt-p-lines')).toBeDisabled()
  await expect(page.getByTestId('mechanic-finding-p-lines').getByTestId('disabled-reason')).toHaveText(copy.alreadyAdopted)
  expect(patches).toHaveLength(0)
  await testInfo.attach('finding-adopt-already-de-375', { body: await page.getByTestId('mechanic-finding-p-lines').screenshot(), contentType: 'image/png' })
})

test('WHEN saving the lines fails with 409 THEN an error shows and the button stays available', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackErrors(page, { status: 409, urlSuffix: `/tasks/${TASK_ID}/line-items` })
  await openOrder(page, { patchStatus: 409, viewport: { width: 375, height: 812 } })
  await page.getByTestId('finding-adopt-p-lines').click()
  await expect(page.locator('[data-sonner-toast]').first()).toContainText('Konflikt')
  await expect(page.getByTestId('finding-adopt-p-lines')).toBeEnabled()
  await testInfo.attach('finding-adopt-failed-409-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('WHEN the order page has a blocking part and an open finding THEN Cmd+K lists the part action and "In Auftrag übernehmen" together', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const errors = trackErrors(page)
  await openOrder(page, { blockingPart: true, viewport: { width: 1280, height: 900 } })
  await expect(page.getByTestId('finding-adopt-p-lines')).toBeEnabled()
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByRole('option', { name: copy.adoptAction })).toBeVisible()
  await expect(page.getByRole('option', { name: new RegExp(deWorkshop.partBlockers.issue) })).toBeVisible()
  await testInfo.attach('finding-adopt-palette-both-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

const banner = deWorkshop.openFindings.banner

test('WHEN the order has an open finding THEN mechanic, time, task and the three answers show without scrolling at 1440x900', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors = trackErrors(page)
  await openOrder(page, { open: true, viewport: { width: 1440, height: 900 } })

  // One line says it at the top of the order; opened, it shows the finding with its answers.
  await expect(page.getByTestId('document-notices').getByText(deWorkshop.orderPage.notice.findings_one.replace('{{count}}', '1'))).toBeInViewport({ ratio: 1 })
  await openOrderNotices(page)
  const finding = page.getByTestId('open-finding-p-lines')
  await expect(finding).toContainText('Lukas Hofer, 04.10.2026, 10:42, Fahrwerk prüfen')
  await expect(finding).toContainText(FINDING)
  await expect(finding.getByRole('button', { name: banner.accept })).toBeInViewport({ ratio: 1 })
  await expect(finding.getByRole('link', { name: banner.call })).toBeInViewport({ ratio: 1 })
  await expect(finding.getByRole('button', { name: banner.reject })).toBeInViewport({ ratio: 1 })
  await expect(page.getByTestId('mechanic-finding-p-lines')).toHaveCount(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await testInfo.attach('open-finding-banner-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

test('WHEN the advisor rejects the open finding on a phone THEN the dialog asks for a reason and the finding leaves the top of the order', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackErrors(page)
  await openOrder(page, { open: true, viewport: { width: 375, height: 812 } })

  await openOrderNotices(page)
  const finding = page.getByTestId('open-finding-p-lines')
  for (const control of [finding.getByRole('button', { name: banner.accept }), finding.getByRole('link', { name: banner.call }), finding.getByRole('button', { name: banner.reject })]) {
    await expect.poll(async () => Math.round((await control.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  }
  await expectNoPageScroll(page)
  await finding.getByRole('button', { name: banner.reject }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel(banner.reasonLabel)).toBeVisible()
  await testInfo.attach('open-finding-reject-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await dialog.getByRole('button', { name: banner.rejectConfirm, exact: true }).click()

  await expect(page.getByTestId('open-findings-banner')).toHaveCount(0)
  expect(errors, 'console or network errors').toEqual([])
})

/** AUT-4825: a finding without lines becomes a task of its own, ready for its lines. */
test('WHEN the advisor accepts a finding without lines on a phone THEN its new task opens with the cursor in the line entry', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackErrors(page)
  // What an open task loads.
  await mockJson(page, '/api/standard-fees/available', [])
  await mockJson(page, '/api/workshop/settings', {})
  await mockJson(page, /\/tasks\/[^/]+\/labor-entries$/, [])
  await openOrder(page, { open: true, textOnly: true, viewport: { width: 375, height: 812 } })

  await openOrderNotices(page)
  await page.getByTestId('open-finding-p-lines').getByRole('button', { name: banner.accept }).click()

  const task = page.getByTestId(`task-details-${NEW_TASK_ID}`)
  const entry = task.getByRole('combobox', { name: deWorkshop.taskLineEditor.searchPlaceholder })
  await expect(entry).toBeFocused()
  await expect(entry).toBeInViewport({ ratio: 1 })
  await expect(page.getByTestId('open-finding-p-lines')).toHaveCount(0)
  await expect(task.getByRole('link', { name: deWorkshop.taskList.fromFinding })).toHaveAttribute('href', /#mechanic-finding-p-lines$/)
  await expect(page.getByTestId('mechanic-finding-p-lines')).toContainText(deWorkshop.mechanicFinding.accepted)
  await expect(page).not.toHaveURL(/focusTask/)
  await expectNoPageScroll(page)
  await testInfo.attach('finding-text-only-new-task-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

/** AUT-4737: the customer's yes on the phone, keyboard only, on a phone screen. */
test('WHEN the advisor records a yes on the phone with the keyboard at 390 px THEN the dialog saves it in one call', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = trackErrors(page)
  await openOrder(page, { open: true, viewport: { width: 390, height: 844 } })
  await openOrderNotices(page)
  const base = `/api/workshop/orders/${ORDER_ID}/findings/p-lines/phone-approval`
  await page.route(AutoCorePage.apiRouteMatcher(`${base}/preview`), (route) =>
    route.fulfill(
      json({
        current_total_gross: '45.60',
        extra_gross: '337.20',
        new_total_gross: '382.80',
        approver_name: 'Erika Musterfrau',
        approver_phone: '+43 660 1234567',
        approval_number_required: false,
        approval_number: null,
        task_waiting: true,
      }, 201),
    ),
  )
  const approvals: Array<Record<string, unknown>> = []
  await page.route(AutoCorePage.apiRouteMatcher(base), (route) => {
    approvals.push(route.request().postDataJSON())
    return route.fulfill(json({ version_id: 'v1', total_gross: '382.80' }, 201))
  })

  const phone = deWorkshop.phoneAnswer
  await page.getByTestId('finding-phone-p-lines').focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('phone-answer-totals')).toContainText('382,80')
  const yes = dialog.getByRole('radio', { name: phone.answers.YES })
  await yes.focus()
  await page.keyboard.press('Space')
  await expect(dialog.getByLabel(phone.name)).toHaveValue('Erika Musterfrau')
  for (const control of [yes, dialog.getByRole('button', { name: phone.save }), dialog.getByLabel(phone.amount)]) {
    await expect.poll(async () => Math.round((await control.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  }
  await expectNoPageScroll(page)
  await testInfo.attach('finding-phone-answer-dialog-de-390', { body: await page.screenshot(), contentType: 'image/png' })

  await dialog.getByRole('button', { name: phone.save }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(approvals).toHaveLength(1)
  expect(approvals[0]).toMatchObject({ expected_total_gross: '382.80', channel: 'PHONE', resume_task: true })
  expect(errors, 'console or network errors').toEqual([])
})
