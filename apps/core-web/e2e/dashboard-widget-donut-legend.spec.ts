import { expect, test, type Locator, type Page } from '@playwright/test'
import { DE_COMMON } from './helpers/de-common'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockListResponse, createMockVehicle } from './utils/mock-factories'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

// AUT-2864: a donut with many values keeps its legend outside the circle, sums the small values and repeats no colour.
const widget = (sourceKey: string, groupByField: string) => ({
  id: 'w1',
  name: 'Diagramm',
  sourceKey,
  sourceLabel: sourceKey,
  href: `/${sourceKey}`,
  displayType: 'donut',
  groupByField,
  createdAt: '2026-12-05T20:57:24.194Z',
})

/** 30 models: the five largest hold 8, 7, 6, 5 and 4 vehicles, the other 25 one each (55 in total). */
const MODEL_COUNTS = [8, 7, 6, 5, 4, ...Array.from({ length: 25 }, () => 1)]
const VEHICLES = MODEL_COUNTS.flatMap((count, model) =>
  Array.from({ length: count }, (_, n) => createMockVehicle({ id: `v-${model}-${n}`, model: `Modell ${model + 1}` })),
)
const CUSTOMERS = Array.from({ length: 21 }, (_, n) => createMockCustomer({ id: `c-${n}`, last_name: `Nachname ${n + 1}` }))

async function openDashboard(page: Page, donut: ReturnType<typeof widget>, rows: unknown[]) {
  const errors = trackErrors(page)
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) => route.fulfill(json({ data: [donut] })))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  for (const path of ['/api/reports/workshop-kpi-targets', '/api/reports/workshop-kpis']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(null)))
  }
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/notices'), (route) => route.fulfill(json([])))
  // The KPI tiles and the other dashboard cards ask these lists too; empty answers keep the flow free of network errors.
  const paths = ['/api/vehicles', '/api/customers', '/api/inventory', '/api/workshop/orders', '/api/vehicles/pickerl-due', '/api/inventory/price-operations']
  for (const path of [...paths, '/api/vehicle-stock/gewaehrleistung-due']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill(json(createMockListResponse(path === `/api/${donut.sourceKey}` ? rows : []))),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill(json({ count: 0, isCapped: false, scopeContextDigest: e2eActiveScopeContextDigest(page) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  // No entry animation: a slice is where its value puts it from the first frame.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dashboard')
  return errors
}

const chart = (page: Page) => page.getByTestId('widget-donut-chart')
const legend = (page: Page) => page.getByTestId('widget-donut-legend')

async function box(locator: Locator) {
  const result = await locator.boundingBox()
  if (!result) throw new Error('element has no box')
  return result
}

/** Viewport shot with the element centred: a full-page shot paints the sticky chrome across the page. */
async function shot(page: Page, target: Locator) {
  await target.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  return page.screenshot()
}

/** Waits until the entry animation has drawn all slices and the whole circle. */
async function drawnCircle(page: Page, slices: number) {
  await expect(page.locator('.recharts-pie-sector')).toHaveCount(slices)
  const circle = page.locator('.recharts-pie')
  await circle.scrollIntoViewIfNeeded()
  await expect.poll(async () => Math.round((await box(circle)).width)).toBeGreaterThanOrEqual(168)
  return circle
}

/** Clicks the middle of the n-th slice: slices run counter-clockwise from three o'clock. */
async function clickSlice(page: Page, values: number[], index: number) {
  const { x, y, width, height } = await box(await drawnCircle(page, values.length))
  const total = values.reduce((sum, value) => sum + value, 0)
  const before = values.slice(0, index).reduce((sum, value) => sum + value, 0)
  const angle = ((before + values[index] / 2) / total) * 2 * Math.PI
  await page.mouse.click(x + width / 2 + Math.cos(angle) * 55, y + height / 2 - Math.sin(angle) * 55)
}

const SLICE_VALUES = [8, 7, 6, 5, 4, 25]

test.describe('AUT-2864 donut with many values', () => {
  for (const width of [1440, 768, 390]) {
    test(`30 values: five plus "Weitere", legend beside no part of the circle (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = await openDashboard(page, widget('vehicles', 'model'), VEHICLES)

      await expect(legend(page).getByRole('listitem')).toHaveCount(6)
      await expect(legend(page).getByRole('button', { name: 'Weitere (25) 25' })).toBeVisible()
      const circle = await drawnCircle(page, 6)

      const circleBox = await box(circle)
      const chartBox = await box(chart(page))
      const legendBox = await box(legend(page))
      expect(legendBox.y).toBeGreaterThanOrEqual(chartBox.y + chartBox.height)
      expect(circleBox.y + circleBox.height).toBeLessThanOrEqual(legendBox.y)
      const colors = await page.locator('.recharts-pie-sector path').evaluateAll((paths) => paths.map((path) => getComputedStyle(path).fill))
      expect(colors).toHaveLength(6)
      expect(new Set(colors).size).toBe(6)

      for (const entry of await legend(page).getByRole('listitem').locator('a, button').all()) {
        expect((await box(entry)).height).toBeGreaterThanOrEqual(44)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      expect(errors).toEqual([])
      await testInfo.attach(`dashboard-donut-30-values-de-${width}`, { body: await shot(page, legend(page)), contentType: 'image/png' })
    })
  }

  test('every slice of a single value opens its filtered list', async ({ page }) => {
    await openDashboard(page, widget('vehicles', 'model'), VEHICLES)
    for (let index = 0; index < 5; index += 1) {
      await page.goto('/dashboard')
      await clickSlice(page, SLICE_VALUES, index)
      await expect(page).toHaveURL(new RegExp(`/vehicles\\?.*filter_model=Modell(\\+|%20)${index + 1}\\b`))
    }
  })

  test('the "Weitere" slice lists the other values, each with its own link', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 900 })
    const errors = await openDashboard(page, widget('vehicles', 'model'), VEHICLES)
    await clickSlice(page, SLICE_VALUES, 5)
    const rest = page.getByTestId('widget-donut-rest')
    await expect(rest.getByRole('link')).toHaveCount(25)
    await expect(page).toHaveURL(/\/dashboard$/)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-donut-other-expanded-de-390', { body: await shot(page, rest), contentType: 'image/png' })
    await rest.getByRole('link', { name: 'Modell 6 1' }).click()
    await expect(page).toHaveURL(/\/vehicles\?.*filter_model=Modell(\+|%20)6\b/)
  })

  test('a slice the list cannot filter says so instead of doing nothing', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 900 })
    const errors = await openDashboard(page, widget('customers', 'last_name'), CUSTOMERS)
    await clickSlice(page, [1, 1, 1, 1, 1, 16], 0)
    await expect(page.getByRole('status').filter({ hasText: 'Nachname 1: kein Filter möglich' })).toBeVisible()
    await expect(page).toHaveURL(/\/dashboard$/)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-donut-no-filter-hint-de-390', { body: await shot(page, page.getByRole('status').filter({ hasText: 'kein Filter' })), contentType: 'image/png' })
  })

  test('when the list cannot be loaded the card shows the error and no chart', async ({ page }, testInfo) => {
    await openDashboard(page, widget('vehicles', 'model'), VEHICLES)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => route.fulfill({ status: 500, body: '' }))
    await page.reload()
    const error = page.getByText(DE_COMMON.dashboard.loadWidgetFailed)
    await expect(error).toBeVisible({ timeout: 15_000 })
    await expect(chart(page)).toHaveCount(0)
    await testInfo.attach('dashboard-donut-load-error-de', { body: await shot(page, error), contentType: 'image/png' })
  })

  test('without rows the card says there is no data and draws no chart', async ({ page }, testInfo) => {
    const errors = await openDashboard(page, widget('vehicles', 'model'), [])
    await expect(page.getByText('Keine Daten', { exact: false }).first()).toBeVisible()
    await expect(chart(page)).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-donut-no-data-de', { body: await shot(page, page.getByText('Keine Daten für dieses Widget.')), contentType: 'image/png' })
  })
})
