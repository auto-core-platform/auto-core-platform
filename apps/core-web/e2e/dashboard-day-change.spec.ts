import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

// AUT-2846: a dashboard left open overnight asks again with the new site day (Europe/Vienna).
const TODAY_TITLE = deWorkshop.dashboard.templates.workshopToday
const OPEN = 'SCHEDULED,INTAKE,IN_PROGRESS'
const EVENING = new Date('2026-12-19T21:30:00Z') // 19.12. 22:30 Vienna
const MORNING = new Date('2026-12-20T06:45:00Z') // 20.12. 07:45 Vienna
const DAY_19_START = '2026-12-18T23:00:00.000Z'
const DAY_20_START = '2026-12-19T23:00:00.000Z'

const WIDGETS = [
  { id: 'today', name: 'workshopToday', href: '/workshop/orders?filter_status=today' },
  { id: 'overdue', name: 'Überfällig', href: `/workshop/orders?filter_statuses=${OPEN}&filter_scheduled_before=today` },
].map((widget) => ({
  ...widget,
  sourceKey: 'workshop-orders',
  sourceLabel: 'Werkstattaufträge',
  displayType: 'metric',
  createdAt: '2026-01-01T00:00:00.000Z',
}))

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

/** The mocked orders by site day: five planned on the 19th and one overdue on the 20th, none planned on the 20th. */
function totalFor(params: URLSearchParams, siteDay: number): number {
  const before = params.get('scheduledBefore')
  // The API resolves "today" itself (AUT-2872).
  if (params.get('workshopDay') === 'today') return siteDay === 19 ? 5 : 1
  if (before === DAY_19_START) return 0
  if (before === DAY_20_START) return 4
  return 0
}

/** The other dashboard cards answer empty, so the screenshots hold no error cards. */
async function mockOtherCards(page: Page) {
  await mockCursorList(page, { path: '/api/vehicle-stock/gewaehrleistung-due', rows: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 1 } })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }))
}

function card(page: Page, title: string): Locator {
  return page.locator('div.rounded-xl').filter({ has: page.getByText(title, { exact: true }) }).last()
}

async function attachCards(page: Page, testInfo: { attach: (name: string, options: { body: Buffer; contentType: string }) => Promise<void> }, name: string) {
  const today = card(page, TODAY_TITLE)
  await today.scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function mockApis(page: Page, requestedDays: string[], site = { day: 19 }) {
  await mockScopeContextHandshake(page)
  await mockOtherCards(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: WIDGETS }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
    const params = new URL(route.request().url()).searchParams
    requestedDays.push(`${params.get('workshopDay') ?? ''}|${params.get('scheduledBefore') ?? ''}`)
    const total = totalFor(params, site.day)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: Array.from({ length: total }, (_, index) => ({ id: `o${index}`, status: 'SCHEDULED' })), meta: { total } }),
    })
  })
}

test.describe('AUT-2846 dashboard across midnight', () => {
  for (const width of [375, 1280]) {
    test(`WHEN the dashboard stays open past midnight THEN "${TODAY_TITLE}" and "Überfällig" show the new day without reload (${width}px)`, async ({ page }, testInfo) => {
      const requestedDays: string[] = []
      await page.setViewportSize({ width, height: 900 })
      await page.clock.install({ time: EVENING })
      const site = { day: 19 }
      await mockApis(page, requestedDays, site)
      await page.goto('/dashboard')
      await expect(card(page, TODAY_TITLE).getByText('5', { exact: true })).toBeVisible()
      await expect(card(page, 'Überfällig').getByText('0', { exact: true })).toBeVisible()
      await attachCards(page, testInfo, `dashboard-evening-before-midnight-de-${width}`)

      // The tab is shown again in the morning: no timer jump, so no card request runs into its timeout.
      site.day = 20
      await page.clock.setFixedTime(MORNING)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))

      await expect.poll(() => requestedDays.filter((day) => day === 'today|').length).toBeGreaterThan(1)
      await expect.poll(() => requestedDays).toContain(`|${DAY_20_START}`)
      await expect(card(page, TODAY_TITLE).getByText('1', { exact: true })).toBeVisible()
      await expect(card(page, 'Überfällig').getByText('4', { exact: true })).toBeVisible()
      await expect(page.getByText('Konnte nicht geladen werden')).toHaveCount(0)
      await attachCards(page, testInfo, `dashboard-morning-new-day-de-${width}`)
    })
  }
})
