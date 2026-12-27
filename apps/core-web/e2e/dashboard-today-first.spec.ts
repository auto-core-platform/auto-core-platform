import { test, expect, type Locator, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { heightOf } from './utils/height-of'
import { DASHBOARD_WIDGET_TEMPLATES } from '../src/features/dashboard-widgets/default-widget-templates'
import commonDe from '../../../locales/de/common.json' with { type: 'json' }
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockSetupStatus, routeSetupStatus, SETUP_STEP_IDS } from './utils/tenant-setup-mock'

/**
 * AUT-2851: today's numbers are on the first screen, Pickerl and Gewährleistung take one card each, and every fixed
 * card can be hidden and shown again per user. All API calls are mocked.
 */

const TEMPLATES = workshopDe.dashboard.templates
const CARDS = workshopDe.dashboard.cards
const VIEWPORTS = [
  { width: 1440, height: 900, touch: false },
  { width: 768, height: 1024, touch: true },
  { width: 390, height: 844, touch: true },
]

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const api = (path: string) => AutoCorePage.apiRouteMatcher(path)

/** The cards a new service advisor gets, in the product's order (AUT-2860): what the first screen really holds. */
const WIDGETS = DASHBOARD_WIDGET_TEMPLATES.filter((template) => template.rolePermission === 'workshop.order.update').map(
  ({ templateKey, sourceKey, href, displayType, metricCalculation }, index) => ({
    id: `w-${index}`,
    // As the API answers: no `templateKey`, the name of a role default is its key.
    name: templateKey,
    sourceKey,
    sourceLabel: sourceKey,
    href,
    displayType,
    metricCalculation,
    createdAt: `2026-01-0${index + 1}T08:00:00.000Z`,
  }),
)
const ORDERS = ['o1', 'o2', 'o3'].map((id) => createMockWorkshopOrder({ id, order_number: id, status: 'SCHEDULED' }))

/** `hidden` is the server's memory: it survives a reload, like the real per-user row. */
async function mockDashboard(page: Page, { saveStatus = 200 } = {}) {
  // The setup checklist is not under test: nothing left to do, so it stays away.
  await routeSetupStatus(page, mockSetupStatus(SETUP_STEP_IDS))
  const server = { hidden: [] as string[], problems: [] as string[] }
  page.on('pageerror', (error) => server.problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) server.problems.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && !(saveStatus >= 400 && response.request().method() === 'PUT')) {
      server.problems.push(`${response.status()} ${response.url()}`)
    }
  })
  await page.addInitScript(() => window.localStorage.setItem('e2e-online-booking-enabled', 'true'))

  await page.route(api('/api/dashboard-widgets'), (route) => route.fulfill(json({ data: WIDGETS, defaultsOffered: true })))
  await page.route(api('/api/dashboard-widgets/hidden-cards'), async (route) => {
    if (route.request().method() === 'PUT') {
      if (saveStatus >= 400) return route.fulfill(json({ message: 'boom' }, saveStatus))
      const { card, hidden } = route.request().postDataJSON() as { card: string; hidden: boolean }
      server.hidden = server.hidden.filter((key) => key !== card).concat(hidden ? [card] : [])
    }
    await route.fulfill(json({ hidden: server.hidden }))
  })
  await mockCursorList(page, { path: '/api/workshop/orders', rows: ORDERS })
  await page.route(api('/api/online-booking/requests/summary'), (route) => route.fulfill(json({ count: 2, nextExpiresAt: null })))
  await page.route(api('/api/vehicles/pickerl-due'), (route) => route.fulfill(json({ data: [], meta: { total: 4 } })))
  await page.route(api('/api/vehicle-stock/gewaehrleistung-due'), (route) => route.fulfill(json({ data: [], meta: { total: 5 } })))
  await page.route(api('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(api('/api/hr/leave/pending'), (route) => route.fulfill(json([])))
  await page.route(api('/api/hr/leave/notices'), (route) => route.fulfill(json([])))
  await page.route(api('/api/reports/workshop-kpi-targets'), (route) => route.fulfill(json(null)))
  await page.route(api('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)))
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/workshop/resources']) {
    await page.route(api(path), (route) => route.fulfill(json([])))
  }
  for (const path of ['/api/customers', '/api/vehicles', '/api/inventory']) {
    await page.route(api(path), (route) => route.fulfill(json({ data: [], meta: { total: 0 } })))
  }
  await mockScopeContextHandshake(page)
  return server
}

/** The card of one day number: the grid cell that holds the widget title. */
const dayCard = (page: Page, title: string) =>
  page.locator('.dashboard-widgets-grid > *').filter({ has: page.getByRole('button', { name: title, exact: true }) })

async function expectOnFirstScreen(locator: Locator, height: number) {
  await expect(locator).toBeVisible()
  const bottomNav = locator.page().locator('nav[data-phone-nav]')
  await expect(async () => {
    const fold = (await bottomNav.isVisible()) ? (await bottomNav.boundingBox())?.y : height
    const box = await locator.boundingBox()
    expect(box && box.y + box.height).toBeLessThanOrEqual(fold ?? 0)
  }).toPass()
}

test.describe('AUT-2851: today comes first on the dashboard', () => {
  for (const { width, height, touch } of VIEWPORTS) {
    test.describe(`${width}x${height}`, () => {
      test.use({ viewport: { width, height }, hasTouch: touch })

      test(`WHEN the dashboard opens THEN today's numbers are visible without scrolling (${width})`, async ({ page }, testInfo) => {
        const server = await mockDashboard(page)
        await page.goto('/dashboard')

        for (const title of [TEMPLATES.workshopToday, TEMPLATES.workshopReady, TEMPLATES.workshopOverdue]) {
          await expectOnFirstScreen(dayCard(page, title).getByRole('button', { name: /^3 / }), height)
        }
        await expectOnFirstScreen(page.getByTestId('booking-requests-dashboard-count'), height)
        const cards = page.locator('.dashboard-widgets-grid > *')
        const order = [TEMPLATES.workshopToday, TEMPLATES.workshopReady, TEMPLATES.workshopOverdue, workshopDe.bookingRequests.dashboardTitle]
        for (const [index, title] of order.entries()) await expect(cards.nth(index)).toContainText(title)
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
        await testInfo.attach(`dashboard-today-first-screen-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(server.problems).toEqual([])
      })

      test(`WHEN due cards are shown THEN one card each links 30, 60 and 90 days (${width})`, async ({ page }, testInfo) => {
        const server = await mockDashboard(page)
        await page.goto('/dashboard')

        for (const [name, path] of [
          [/Pickerl fällig in (\d+) Tagen/, '/vehicles/pickerl-due?filter_window='],
          [/Gewährleistung endet in (\d+) Tagen/, '/vehicles/gewaehrleistung-due?days='],
        ] as const) {
          const links = page.getByRole('link', { name })
          await expect(links).toHaveCount(3)
          for (const [index, days] of [30, 60, 90].entries()) {
            await expect(links.nth(index)).toHaveAttribute('href', `${path}${days}`)
            await expect(async () => {
              const box = await links.nth(index).boundingBox()
              expect(Math.round(Math.min(box?.width ?? 0, box?.height ?? 0))).toBeGreaterThanOrEqual(44)
            }).toPass()
          }
          // All three sit in one card, side by side.
          const tops = await links.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top))
          expect(new Set(tops).size).toBe(1)
        }
        await page.getByRole('link', { name: /Gewährleistung endet in 90 Tagen/ }).scrollIntoViewIfNeeded()
        await testInfo.attach(`dashboard-due-cards-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(server.problems).toEqual([])

        await page.getByRole('link', { name: /Pickerl fällig in 60 Tagen/ }).click()
        await expect(page).toHaveURL(/\/vehicles\/pickerl-due\?filter_window=60/)
      })
    })
  }

  test.describe('a failed due count at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })

    test('WHEN the Pickerl counts fail THEN each number shows a 44px retry inside the screen', async ({ page }, testInfo) => {
      await mockDashboard(page)
      await page.route(api('/api/vehicles/pickerl-due'), (route) => route.fulfill(json({ message: 'boom' }, 500)))
      await page.goto('/dashboard')

      const card = page.locator('.rounded-xl').filter({ has: page.getByRole('link', { name: /Pickerl fällig in 30 Tagen/ }) })
      const retries = card.getByRole('button', { name: commonDe.dashboard.retry })
      await expect(retries).toHaveCount(3)
      for (const retry of await retries.all()) {
        await expect(async () => {
          const box = await retry.boundingBox()
          expect(Math.round(Math.min(box?.width ?? 0, box?.height ?? 0))).toBeGreaterThanOrEqual(44)
          expect(box && Math.round(box.x + box.width)).toBeLessThanOrEqual(375)
        }).toPass()
      }
      await retries.last().scrollIntoViewIfNeeded()
      await testInfo.attach('dashboard-due-card-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test.describe('hide and show at 390px', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

    test('WHEN a card is hidden THEN it stays hidden after a reload and can be shown again', async ({ page }, testInfo) => {
      const server = await mockDashboard(page)
      await page.goto('/dashboard')
      const pickerl = page.getByRole('link', { name: /Pickerl fällig in 30 Tagen/ })
      await expect(pickerl).toBeVisible()

      const trigger = page.getByRole('button', { name: workshopDe.dashboard.toggleCards })
      await expect.poll(heightOf(trigger)).toBeGreaterThanOrEqual(44)
      await trigger.click()
      const item = page.getByRole('menuitemcheckbox', { name: CARDS.pickerl })
      await expect(item).toHaveAttribute('aria-checked', 'true')
      await expect.poll(heightOf(item)).toBeGreaterThanOrEqual(44)
      await item.click()
      await expect(item).toHaveAttribute('aria-checked', 'false')
      await expect.poll(() => server.hidden).toEqual(['pickerl'])
      await testInfo.attach('dashboard-cards-menu-pickerl-off-de-390', { body: await page.screenshot(), contentType: 'image/png' })

      await page.reload()
      await expect(page.getByRole('link', { name: /Gewährleistung endet in 30 Tagen/ })).toBeVisible()
      await expect(pickerl).toHaveCount(0)
      // The card's old place is below the fold: centre its neighbour, so the picture shows the gap closed.
      await page.getByRole('link', { name: /Gewährleistung endet in 30 Tagen/ }).evaluate((link) => link.scrollIntoView({ block: 'center' }))
      await testInfo.attach('dashboard-pickerl-card-hidden-de-390', { body: await page.screenshot(), contentType: 'image/png' })

      await trigger.click()
      await item.click()
      await page.keyboard.press('Escape')
      await expect(pickerl).toBeVisible()
      await expect.poll(() => server.hidden).toEqual([])
      await pickerl.scrollIntoViewIfNeeded()
      await testInfo.attach('dashboard-pickerl-card-shown-again-de-390', { body: await page.screenshot(), contentType: 'image/png' })
      expect(server.problems).toEqual([])
    })

    test('WHEN every fixed card is hidden THEN only today and the menu remain', async ({ page }, testInfo) => {
      const server = await mockDashboard(page)
      server.hidden = Object.keys(CARDS)
      await page.goto('/dashboard')

      await expect(dayCard(page, TEMPLATES.workshopToday).getByRole('button', { name: /^3 / })).toBeVisible()
      await expect(page.getByRole('button', { name: workshopDe.dashboard.toggleCards })).toBeVisible()
      await expect(page.getByRole('link', { name: /Pickerl|Gewährleistung endet/ })).toHaveCount(0)
      await expect(page.getByTestId('booking-requests-dashboard-count')).toHaveCount(0)
      for (const card of ['dashboard-revenue', 'dashboard-receivables', 'dashboard-workshop-sites']) {
        await expect(page.getByTestId(card)).toHaveCount(0)
      }
      // The whole page: the place of the fixed cards is below the first screen.
      await testInfo.attach('dashboard-all-fixed-cards-hidden-de-390', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(server.problems).toEqual([])
    })

    test('WHEN saving the choice fails THEN the card stays and a message says so', async ({ page }, testInfo) => {
      const server = await mockDashboard(page, { saveStatus: 500 })
      await page.goto('/dashboard')
      const pickerl = page.getByRole('link', { name: /Pickerl fällig in 30 Tagen/ })
      await expect(pickerl).toBeVisible()

      await page.getByRole('button', { name: workshopDe.dashboard.toggleCards }).click()
      await page.getByRole('menuitemcheckbox', { name: CARDS.pickerl }).click()

      await expect(page.locator('[data-sonner-toast]')).toBeVisible()
      await expect(page.getByRole('menuitemcheckbox', { name: CARDS.pickerl })).toHaveAttribute('aria-checked', 'true')
      await testInfo.attach('dashboard-card-hide-save-error-de-390', { body: await page.screenshot(), contentType: 'image/png' })
      expect(server.problems.filter((problem) => problem.startsWith('pageerror'))).toEqual([])
    })
  })

  test('WHEN Cmd+K runs "Karten ein- und ausblenden" THEN the cards menu opens', async ({ page }, testInfo) => {
    const server = await mockDashboard(page)
    await page.goto('/dashboard?action=dashboard.toggleCards')

    await expect(page.getByRole('menuitemcheckbox', { name: CARDS.pickerl })).toBeVisible()
    await expect(page).toHaveURL(/\/dashboard$/)
    await testInfo.attach('dashboard-cards-menu-from-action-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
    expect(server.problems).toEqual([])
  })
})
