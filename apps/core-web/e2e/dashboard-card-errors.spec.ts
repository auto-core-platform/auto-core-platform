import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockListResponse } from './utils/mock-factories'

const DE_WORKSHOP = workshopDe

/**
 * AUT-1253: dashboard cards show an error state with a per-card retry instead of a fake 0.
 * All API calls are mocked.
 */

const STOCK_AGE = AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age')
const INVENTORY = AutoCorePage.apiRouteMatcher('/api/inventory')

const WIDGET = {
  id: 'widget-error-1',
  name: 'Failing Widget',
  sourceKey: 'inventory',
  sourceLabel: 'Inventory',
  href: '/inventory?search=',
  displayType: 'list',
  createdAt: '2026-01-01T00:00:00Z',
}

async function seedWidget(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [WIDGET] }) }),
  )
}

const WATCHED = /\/api\/(vehicle-stock\/reports\/stock-age|reports\/workshop-kpis|inventory)/

/**
 * Collects console and page errors. "Failed to load resource" lines are network noise (also from unmocked endpoints
 * without a backend), so network health is asserted per response instead: after `recovered()` none of the watched
 * endpoints may answer with an error status.
 */
function trackUnexpectedErrors(page: Page) {
  const errors: string[] = []
  let recovered = false
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (recovered && response.status() >= 400 && WATCHED.test(response.url())) errors.push(`${response.status()} ${response.url()}`)
  })
  return { errors, recovered: () => (recovered = true) }
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-1253: dashboard card error states', () => {
  test('stock-age card shows error instead of 0 / € 0,00 and retry reloads only this card', async ({ page }, testInfo) => {
    let failing = true
    let inventoryCalls = 0
    const tracker = trackUnexpectedErrors(page)
    await seedWidget(page)
    await page.route(STOCK_AGE, async (route) => {
      if (failing) return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], summary: { over_90_count: 7, over_90_cost_basis: '1000.00' }, meta: { total: 7 } }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
    )
    await page.route(INVENTORY, async (route) => {
      inventoryCalls += 1
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) })
    })

    await page.goto('/dashboard')

    const card = page.locator('.rounded-xl').filter({ has: page.getByRole('link', { name: /Standzeit/ }) })
    await expect(card.getByText(DE_COMMON.dashboard.cardLoadFailed)).toBeVisible()
    await expect(card.getByText('€ 0,00')).toHaveCount(0)
    await expect(card.getByRole('button', { name: DE_COMMON.dashboard.retry })).toBeVisible()
    await attach(page, testInfo, 'dashboard-stock-age-error-de-desktop')

    await expect(page.getByText(DE_COMMON.dashboard.noWidgetData)).toBeVisible()
    const before = inventoryCalls
    expect(before).toBeGreaterThan(0)
    failing = false
    tracker.recovered()
    await card.getByRole('button', { name: DE_COMMON.dashboard.retry }).click()
    await expect(card.getByText('7', { exact: true })).toBeVisible()
    await expect(card.getByText(DE_COMMON.dashboard.cardLoadFailed)).toHaveCount(0)
    await expect(card.getByText('7', { exact: true })).toBeVisible()
    expect(inventoryCalls).toBe(before)
    expect(tracker.errors).toEqual([])
    await attach(page, testInfo, 'dashboard-stock-age-recovered-de-desktop')
  })

  test('custom widget shows error with retry at 375px and recovers', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    let failing = true
    const tracker = trackUnexpectedErrors(page)
    await seedWidget(page)
    await page.route(STOCK_AGE, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' } }) }))
    await page.route(INVENTORY, async (route) =>
      failing
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
        : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
    )

    await page.goto('/dashboard')

    const retry = page.locator('.dashboard-widgets-grid').getByRole('button', { name: DE_COMMON.dashboard.retry })
    await expect(page.getByText(DE_COMMON.dashboard.loadWidgetFailed)).toBeVisible()
    await expect(retry).toBeVisible()
    expect((await retry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await retry.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-widget-error-de-375')

    failing = false
    tracker.recovered()
    await retry.click()
    await expect(page.getByText(DE_COMMON.dashboard.noWidgetData)).toBeVisible()
    await page.getByText(DE_COMMON.dashboard.noWidgetData).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-widget-recovered-de-375')
    expect(tracker.errors).toEqual([])
  })

  test('a real zero stays 0 without error state', async ({ page }, testInfo) => {
    await page.route(STOCK_AGE, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } }) }),
    )

    await page.goto('/dashboard')

    const card = page.locator('.rounded-xl').filter({ has: page.getByRole('link', { name: /Standzeit/ }) })
    await expect(card.getByText('0', { exact: true })).toBeVisible()
    await expect(card.getByRole('button', { name: DE_COMMON.dashboard.retry })).toHaveCount(0)
    await attach(page, testInfo, 'dashboard-stock-age-zero-de-desktop')
  })

  test('workshop KPI card tells error (with retry) from no data (without retry)', async ({ page }, testInfo) => {
    let failing = true
    const tracker = trackUnexpectedErrors(page)
    await page.route(STOCK_AGE, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' } }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
      failing
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
        : route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
    )

    await page.goto('/dashboard')

    const card = page.locator('div.rounded-xl').filter({ hasText: DE_WORKSHOP.kpi.title }).last()
    await expect(card.getByText(DE_COMMON.dashboard.cardLoadFailed)).toBeVisible()
    await expect(card.getByText(DE_WORKSHOP.kpi.empty)).toHaveCount(0)
    await card.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-workshop-kpi-error-de-desktop')

    failing = false
    tracker.recovered()
    await card.getByRole('button', { name: DE_COMMON.dashboard.retry }).click()
    await expect(card.getByText(DE_WORKSHOP.kpi.empty)).toBeVisible()
    await expect(card.getByRole('button', { name: DE_COMMON.dashboard.retry })).toHaveCount(0)
    await card.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-workshop-kpi-empty-de-desktop')
    expect(tracker.errors).toEqual([])
  })

  test('workshop KPI card flags a failed previous month with its own retry', async ({ page }, testInfo) => {
    let previousFailing = true
    const tracker = trackUnexpectedErrors(page)
    const totals = { utilisation_percent: '80', productivity_percent: '90' }
    // The browser's clock decides which month is "current", not the test runner's.
    const currentFrom = await page.evaluate(() => {
      const now = new Date()
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
    })
    await page.route(STOCK_AGE, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' } }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => {
      const isCurrent = new URL(route.request().url()).searchParams.get('from') === currentFrom
      if (!isCurrent && previousFailing) return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ totals, rows: [] }) })
    })

    await page.goto('/dashboard')

    const card = page.locator('div.rounded-xl').filter({ hasText: DE_WORKSHOP.kpi.title }).last()
    await expect(card.getByText(DE_WORKSHOP.kpi.previousMonthFailed)).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-workshop-kpi-previous-month-error-de-desktop')

    previousFailing = false
    tracker.recovered()
    await card.getByRole('button', { name: DE_COMMON.dashboard.retry }).click()
    await expect(card.getByText(DE_WORKSHOP.kpi.previousMonthFailed)).toHaveCount(0)
    await attach(page, testInfo, 'dashboard-workshop-kpi-previous-month-recovered-de-desktop')
    expect(tracker.errors).toEqual([])
  })

  test('custom widget whose request hangs shows error with retry, not "no data"', async ({ page }, testInfo) => {
    test.setTimeout(60_000)
    const tracker = trackUnexpectedErrors(page)
    tracker.recovered()
    await seedWidget(page)
    await page.route(STOCK_AGE, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' } }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
    )
    await page.route(INVENTORY, () => new Promise<void>(() => {}))

    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    await expect(grid.getByText(DE_COMMON.dashboard.loadWidgetFailed)).toBeVisible({ timeout: 25_000 })
    await expect(grid.getByRole('button', { name: DE_COMMON.dashboard.retry })).toBeVisible()
    await expect(page.getByText(DE_COMMON.dashboard.noWidgetData)).toHaveCount(0)
    await grid.getByText(DE_COMMON.dashboard.loadWidgetFailed).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-widget-timeout-error-de-desktop')
    expect(tracker.errors).toEqual([])
  })

  test('stock-age card: loading shows no cost basis, a hanging request ends in error with retry', async ({ page }, testInfo) => {
    test.setTimeout(60_000)
    let hanging = true
    const tracker = trackUnexpectedErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
    )
    await page.route(STOCK_AGE, (route) =>
      hanging
        ? new Promise<void>(() => {})
        : route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: [], summary: { over_90_count: 4, over_90_cost_basis: '500.00' }, meta: { total: 4 } }),
          }),
    )

    await page.goto('/dashboard')

    const card = page.locator('.rounded-xl').filter({ has: page.getByRole('link', { name: /Standzeit/ }) })
    await expect(card).toBeVisible()
    await expect(card.getByText(/Kostenbasis/)).toHaveCount(0)
    await expect(card.getByText(DE_COMMON.dashboard.cardLoadFailed)).toHaveCount(0)
    await attach(page, testInfo, 'dashboard-stock-age-loading-de-desktop')

    await expect(card.getByText(DE_COMMON.dashboard.cardLoadFailed)).toBeVisible({ timeout: 35_000 })
    await expect(card.getByText('€ 0,00')).toHaveCount(0)
    await card.getByRole('button', { name: DE_COMMON.dashboard.retry }).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-stock-age-timeout-error-de-desktop')

    hanging = false
    tracker.recovered()
    await card.getByRole('button', { name: DE_COMMON.dashboard.retry }).click()
    await expect(card.getByText('4', { exact: true })).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-stock-age-timeout-recovered-de-desktop')
    expect(tracker.errors).toEqual([])
  })

  test('workshop KPI previous-month error keeps a 44px retry at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const totals = { utilisation_percent: '80', productivity_percent: '90' }
    const currentFrom = await page.evaluate(() => {
      const now = new Date()
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
    })
    await page.route(STOCK_AGE, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' } }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
      new URL(route.request().url()).searchParams.get('from') === currentFrom
        ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ totals, rows: [] }) })
        : route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    )

    await page.goto('/dashboard')

    const card = page.locator('div.rounded-xl').filter({ hasText: DE_WORKSHOP.kpi.title }).last()
    await expect(card.getByText(DE_WORKSHOP.kpi.previousMonthFailed)).toBeVisible()
    await expect(card.getByText(/Vormonat —/)).toHaveCount(0)
    const retry = card.getByRole('button', { name: DE_COMMON.dashboard.retry })
    expect((await retry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await card.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-workshop-kpi-previous-month-error-de-375')
  })
})
