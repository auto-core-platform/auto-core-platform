import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'

// AUT-2846: a dashboard left open overnight asks again with the new site day (Europe/Vienna).
const OPEN = 'SCHEDULED,INTAKE,IN_PROGRESS'
const EVENING = new Date('2026-12-19T21:30:00Z') // 19.12. 22:30 Vienna
const MORNING = new Date('2026-12-20T06:45:00Z') // 20.12. 07:45 Vienna
const DAY_19_START = '2026-12-18T23:00:00.000Z'
const DAY_20_START = '2026-12-19T23:00:00.000Z'

const WIDGETS = [
  { id: 'today', name: 'Heute geplant', href: `/workshop/orders?filter_statuses=${OPEN}&filter_scheduled_from=today&filter_scheduled_before=tomorrow` },
  { id: 'overdue', name: 'Überfällig', href: `/workshop/orders?filter_statuses=${OPEN}&filter_scheduled_before=today` },
].map((widget) => ({
  ...widget,
  sourceKey: 'workshop-orders',
  sourceLabel: 'Werkstattaufträge',
  displayType: 'metric',
  createdAt: '2026-01-01T00:00:00.000Z',
}))

/** The mocked orders by site day: five planned on the 19th and one overdue on the 20th, none planned on the 20th. */
function totalFor(params: URLSearchParams): number {
  const from = params.get('scheduledFrom')
  const before = params.get('scheduledBefore')
  if (from === DAY_19_START) return 5
  if (from === DAY_20_START) return 1
  if (before === DAY_19_START) return 0
  if (before === DAY_20_START) return 4
  return 0
}

async function mockApis(page: Page, requestedDays: string[]) {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: WIDGETS }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
    const params = new URL(route.request().url()).searchParams
    requestedDays.push(`${params.get('scheduledFrom') ?? ''}|${params.get('scheduledBefore') ?? ''}`)
    const total = totalFor(params)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: Array.from({ length: total }, (_, index) => ({ id: `o${index}`, status: 'SCHEDULED' })), meta: { total } }),
    })
  })
}

test.describe('AUT-2846 dashboard across midnight', () => {
  for (const width of [375, 1280]) {
    test(`WHEN the dashboard stays open past midnight THEN "Heute geplant" and "Überfällig" show the new day without reload (${width}px)`, async ({ page }, testInfo) => {
      const requestedDays: string[] = []
      await page.setViewportSize({ width, height: 900 })
      await page.clock.install({ time: EVENING })
      await mockApis(page, requestedDays)
      await page.goto('/dashboard')
      await expect(page.getByText('Heute geplant', { exact: true })).toBeVisible()
      await expect(page.getByText('5', { exact: true }).first()).toBeVisible()
      await testInfo.attach(`dashboard-evening-before-midnight-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.clock.setFixedTime(MORNING)
      await page.clock.runFor(60_000)

      await expect.poll(() => requestedDays).toContain(`${DAY_20_START}|2026-12-20T23:00:00.000Z`)
      await expect(page.getByText('1', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('4', { exact: true }).first()).toBeVisible()
      await testInfo.attach(`dashboard-morning-new-day-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
