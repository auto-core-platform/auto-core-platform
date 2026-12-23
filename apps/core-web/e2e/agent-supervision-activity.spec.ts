import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { ORDER_ID, openSupervision, watchErrors } from './helpers/agent-proposals'

/** AUT-2805: the Activity tab filters by shown titles, names the record and shows submitted proposals as such. */

const TRACE = '22222222-2805-4000-8000-000000000001'
const USER_ID = '99999999-2805-4000-8000-000000000001'
const TASK_ID = '23c36e82-2805-4000-8000-000000000001'

const subject = {
  order: { id: ORDER_ID, label: 'WO-2026-0052' },
  customer: { id: 'cust-1', label: 'Max Mustermann' },
  vehicle: { id: 'veh-1', label: 'VW Golf · G-12345AB' },
}

const row = (id: string, patch: Record<string, unknown>) => ({
  id,
  tenantId: 'test-tenant',
  traceId: TRACE,
  actorType: 'AGENT',
  agentId: 'workshop-agent',
  tier: 'PROPOSE',
  onBehalfOfUserId: USER_ID,
  onBehalfOfUserName: null,
  onBehalfOfUserEmail: null,
  reversible: false,
  subject,
  createdAt: '2026-10-04T12:00:00.000Z',
  ...patch,
})

const submitted = row('log-submitted', { actionType: 'mcp.propose_workshop_booking', status: 'PROPOSED' })
const approved = row('log-approved', {
  actionType: 'workshop.booking_package',
  status: 'EXECUTED',
  actorType: 'USER',
  onBehalfOfUserName: 'Erika Huber',
})

const detail = {
  logs: [submitted, approved],
  auditEntries: [
    {
      id: 'audit-1',
      tenantId: 'test-tenant',
      entityType: 'WorkshopTask',
      entityId: TASK_ID,
      entityLabel: null,
      action: 'CREATE',
      actorUserId: USER_ID,
      actorName: 'Franz Gruber',
      actorType: 'USER',
      occurredAt: '2026-10-04T12:05:01.000Z',
    },
  ],
}

async function openActivity(page: Page, list: (query: URLSearchParams) => { status?: number; data: unknown[] }) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/agent-actions/${TRACE}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-actions'), async (route) => {
    const url = new URL(route.request().url())
    const { status = 200, data } = list(url.searchParams)
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ data }) })
  })
  await openSupervision(page, [])
  await page.getByTestId('tab-activity').click()
}

/** The backend filter, as far as this spec needs it. */
const filtered = (query: URLSearchParams) => {
  const codes = query.get('actionTypes')?.split(',')
  const status = query.get('status')
  return {
    data: [submitted, approved].filter(
      (entry) =>
        (!codes || codes.includes(entry.actionType as string)) && (!status || entry.status === status),
    ),
  }
}

for (const width of [375, 1280]) {
  test(`WHEN a proposal is submitted and approved THEN both rows name action and record, and only the approval a decider at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await openActivity(page, filtered)

    const first = page.getByTestId('activity-row-log-submitted')
    const second = page.getByTestId('activity-row-log-approved')
    for (const item of [first, second]) {
      await expect(item.getByText(DE_AGENT.actionTypes.workshop_booking_package.label)).toBeVisible()
    }
    await expect(first.getByText('Vorgeschlagen', { exact: true })).toBeVisible()
    await expect(first.getByText('Unbekannt')).toHaveCount(0)
    await expect(first.getByTestId('activity-decided-by-log-submitted')).toHaveCount(0)
    await expect(second.getByTestId('activity-decided-by-log-approved')).toContainText('Erika Huber')
    const order = first.getByTestId('activity-subject-order-log-submitted')
    await expect(order).toContainText('WO-2026-0052')
    await expect(order).toHaveAttribute('href', new RegExp(ORDER_ID))
    await expect(first.getByTestId('activity-subject-customer-log-submitted')).toContainText('Max Mustermann')
    if (width === 375) expect((await order.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await order.scrollIntoViewIfNeeded()
    await testInfo.attach(`aut-2805-activity-rows-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })

  test(`WHEN the shown action name and status Vorgeschlagen are selected THEN the matching row is found at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await openActivity(page, filtered)

    await page.getByTestId('filter-action-select').selectOption({ label: DE_AGENT.actionTypes.workshop_booking_package.label })
    await expect(page.locator('[data-testid^="activity-row-"]')).toHaveCount(2)
    await page.getByTestId('filter-status-select').selectOption({ label: 'Vorgeschlagen' })
    await expect(page.locator('[data-testid^="activity-row-"]')).toHaveCount(1)
    await expect(page.getByTestId('activity-row-log-submitted')).toBeVisible()
    await testInfo.attach(`aut-2805-activity-filter-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })

  test(`WHEN the detail dialog opens THEN it shows names, no UUID and no internal terms at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await openActivity(page, filtered)

    await page.getByTestId('activity-trace-btn-log-approved').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Werkstattaufgabe')).toBeVisible()
    await expect(dialog.getByText(DE_AGENT.actionTypes.workshop_booking_package.label)).toHaveCount(2)
    await expect(dialog.getByText('Erika Huber')).toBeVisible()
    await expect(dialog.getByText('Benutzer: Franz Gruber')).toBeVisible()
    await expect(dialog).not.toContainText(DE_AGENT.common.unknownUser)
    await expect(dialog).not.toContainText(/[0-9a-f]{8}-[0-9a-f]{4}|23c36e82|ADR-|WorkshopTask|workshop[._]|mcp\./)
    await testInfo.attach(`aut-2805-activity-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('WHEN no row matches the selected action THEN the empty state shows', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await openActivity(page, filtered)

  await page.getByTestId('filter-action-select').selectOption({ label: DE_AGENT.actionTypes.payment_record.label })
  await expect(page.getByTestId('activity-empty-state')).toBeVisible()
  await testInfo.attach('aut-2805-activity-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

test('WHEN the activity list fails to load THEN an error with retry shows', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openActivity(page, () => ({ status: 500, data: [] }))

  await expect(page.getByRole('button', { name: DE_AGENT.common.retry })).toBeVisible({ timeout: 30_000 })
  await testInfo.attach('aut-2805-activity-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
