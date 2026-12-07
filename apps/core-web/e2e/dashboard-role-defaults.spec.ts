import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockListResponse } from './utils/mock-factories'

/**
 * AUT-1260: a first-time user sees role defaults with real numbers; each links to the filtered order list; the empty
 * state offers "Widget hinzufügen". All API calls are mocked.
 */

const ORDERS = AutoCorePage.apiRouteMatcher('/api/workshop/orders')
const WIDGET_STORAGE_KEY = 'acp:dashboard-widgets:e2e-test-user'

const ORDER_ROWS = [
  { id: 'o1', order_number: 'WA-1', status: 'SCHEDULED', customer: { last_name: 'Huber' } },
  { id: 'o2', order_number: 'WA-2', status: 'IN_PROGRESS', customer: { last_name: 'Maier' } },
  { id: 'o3', order_number: 'WA-3', status: 'COMPLETED', customer: { last_name: 'Gruber' } },
]

function trackErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  return errors
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function mockOrders(page: Page, requested: URL[]) {
  await page.route(ORDERS, async (route) => {
    const url = new URL(route.request().url())
    requested.push(url)
    const statuses = url.searchParams.get('statuses')?.split(',')
    const rows = statuses ? ORDER_ROWS.filter((row) => statuses.includes(row.status)) : ORDER_ROWS
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse(rows)) })
  })
}

test.describe('AUT-1260: role default widgets on the dashboard', () => {
  test('first visit shows Heute geplant, Fertig zur Abholung and Überfällig with numbers; click opens the filtered list', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requested: URL[] = []
    await mockOrders(page, requested)

    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    await expect(grid.getByText(workshopDe.dashboard.templates.workshopToday)).toBeVisible()
    await expect(grid.getByText(workshopDe.dashboard.templates.workshopReady)).toBeVisible()
    await expect(grid.getByText(workshopDe.dashboard.templates.workshopOverdue)).toBeVisible()
    await expect(grid.getByText('WA-3')).toBeVisible()
    expect(requested.some((url) => url.searchParams.get('statuses') === 'COMPLETED')).toBe(true)
    expect(requested.some((url) => url.searchParams.get('scheduledFrom') && url.searchParams.get('scheduledBefore'))).toBe(true)
    await attach(page, testInfo, 'dashboard-role-defaults-de-desktop')

    await grid.getByRole('button', { name: workshopDe.dashboard.templates.workshopToday, exact: true }).click()
    await expect(page).toHaveURL(/\/workshop\/orders\?.*filter_statuses=SCHEDULED,INTAKE,IN_PROGRESS&filter_scheduled_from=today/)
    await expect.poll(() => requested.some((url) => url.pathname.endsWith('/capped-count') || url.searchParams.get('scheduledFrom') !== null)).toBe(true)
    await attach(page, testInfo, 'dashboard-today-link-filtered-list-de-desktop')
    expect(errors).toEqual([])
  })

  test('defaults are usable at 375px with 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockOrders(page, [])
    await page.goto('/dashboard')

    const title = page.locator('.dashboard-widgets-grid').getByRole('button', { name: workshopDe.dashboard.templates.workshopToday, exact: true })
    await expect(title).toBeVisible()
    expect((await title.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await title.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-role-defaults-de-375')
  })

  test('empty dashboard offers Widget hinzufügen and adds a source without leaving the page', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockOrders(page, [])
    await page.addInitScript(
      ([key]) => window.localStorage.setItem(key, '[]'),
      [WIDGET_STORAGE_KEY],
    )

    await page.goto('/dashboard')

    await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()
    const add = page.getByRole('button', { name: workshopDe.dashboard.addWidget })
    expect((await add.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await attach(page, testInfo, 'dashboard-empty-state-de-desktop')

    await add.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await attach(page, testInfo, 'dashboard-source-picker-de-desktop')

    await page.getByRole('dialog').getByRole('button', { name: 'Werkstattaufträge' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(page.locator('.dashboard-widgets-grid').getByText('WA-1')).toBeVisible()
    await attach(page, testInfo, 'dashboard-widget-added-from-picker-de-desktop')
    expect(errors).toEqual([])
  })

  test('a failing order request shows the widget error state, not a fake zero', async ({ page }, testInfo) => {
    await page.route(ORDERS, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
    await page.goto('/dashboard')

    await expect(page.getByText(DE_COMMON.dashboard.loadWidgetFailed).first()).toBeVisible()
    await attach(page, testInfo, 'dashboard-role-defaults-error-de-desktop')
  })
})
