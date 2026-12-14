import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-2340: ACCOUNTING sees finance widgets with real numbers on the first visit (no workshop day widgets), each links
 * to the filtered invoice list, and "Widget hinzufügen" offers the source "Ausgangsrechnungen". API calls are mocked;
 * any console error, failed request or response >= 400 fails the test.
 */

const WIDGET_STORAGE_KEY = 'acp:dashboard-widgets:e2e-test-user'
const TEMPLATES = workshopDe.dashboard.templates
const DAY_MS = 86_400_000

const dayOffset = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString()

const invoice = (id: string, number: string, status: string, outstanding: string, dueInDays: number) => ({
  id,
  invoice_number: number,
  status,
  outstanding_amount: outstanding,
  total_gross: '120.00',
  due_date: dayOffset(dueInDays),
  customer: { id: `c-${id}`, type: 'PRIVATE', first_name: 'Anna', last_name: `Kunde${id}` },
})

const INVOICES = [
  invoice('1', 'RE-1', 'ISSUED', '120.00', -10),
  invoice('2', 'RE-2', 'ISSUED', '120.00', -3),
  invoice('3', 'RE-3', 'ISSUED', '120.00', 14),
  invoice('4', 'RE-4', 'PAID', '0.00', -20),
  invoice('5', 'RE-5', 'DRAFT', '0.00', 30),
]

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

function trackProblems(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  return problems
}

async function openAs(page: Page, role: string, invoices: unknown[] = INVOICES) {
  await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
  await ensureDefaultScopeContextHandshake(page)
  let stored: Array<Record<string, unknown>> = []
  await page.route(/.*\/api\/dashboard-widgets(\/[^/?]+)?(\?.*)?$/, async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      const created = { ...request.postDataJSON(), createdAt: new Date().toISOString() }
      stored = [created, ...stored]
      await route.fulfill({ ...json(created), status: 201 })
      return
    }
    const data = [...stored].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id)))
    await route.fulfill(json({ data }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), (route) => route.fulfill(json(invoices)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) => route.fulfill(json({ data: [], meta: { total: 0 } })))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)))
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-2340: ACCOUNTING default widgets', () => {
  test('first visit shows Überfällige and Offene Rechnungen with real numbers, no workshop day widgets; click opens the filtered list', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    await openAs(page, 'ACCOUNTING')
    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    const card = (title: string) => grid.locator('> *').filter({ has: page.getByRole('button', { name: title, exact: true }) })
    await expect(card(TEMPLATES.invoicesOverdue).getByText('2', { exact: true })).toBeVisible()
    await expect(grid.getByRole('button', { name: TEMPLATES.invoicesOpen, exact: true })).toBeVisible()
    await expect(grid.getByText('RE-3')).toBeVisible()
    for (const title of [TEMPLATES.workshopToday, TEMPLATES.workshopReady, TEMPLATES.workshopOverdue]) {
      await expect(grid.getByRole('button', { name: title, exact: true })).toHaveCount(0)
    }
    await grid.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-accounting-finance-widgets-de-desktop')

    await grid.getByRole('button', { name: TEMPLATES.invoicesOverdue, exact: true }).click()
    await expect(page).toHaveURL(/\/sales\/invoices\?filter_status=OVERDUE/)
    expect(problems).toEqual([])
  })

  test('finance widgets are usable at 375px with 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openAs(page, 'ACCOUNTING')
    await page.goto('/dashboard')

    const title = page.locator('.dashboard-widgets-grid').getByRole('button', { name: TEMPLATES.invoicesOverdue, exact: true })
    await expect(title).toBeVisible()
    expect((await title.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await title.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-accounting-finance-widgets-de-375')
  })

  test('no invoices: the overdue widget shows a real zero, no error', async ({ page }, testInfo) => {
    const problems = trackProblems(page)
    await openAs(page, 'ACCOUNTING', [])
    await page.goto('/dashboard')

    const grid = page.locator('.dashboard-widgets-grid')
    const card = grid.locator('> *').filter({ has: page.getByRole('button', { name: TEMPLATES.invoicesOverdue, exact: true }) })
    await expect(card.getByText('0', { exact: true })).toBeVisible()
    await grid.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'dashboard-accounting-no-invoices-de-desktop')
    expect(problems).toEqual([])
  })

  test('Widget hinzufügen offers the invoices source to ACCOUNTING', async ({ page }, testInfo) => {
    await openAs(page, 'ACCOUNTING')
    // An empty dashboard (defaults already offered) is where the source picker is the primary action.
    await page.addInitScript(([key]) => {
      window.localStorage.setItem(key, '[]')
      window.localStorage.setItem(`${key}:defaults`, '1')
    }, [WIDGET_STORAGE_KEY])
    await page.goto('/dashboard')
    await page.getByRole('button', { name: workshopDe.dashboard.addWidget }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: 'Ausgangsrechnungen' })).toBeVisible()
    await attach(page, testInfo, 'dashboard-accounting-source-picker-de-desktop')
  })

  test('role matrix: TECH gets no finance widgets and is not offered the invoices source', async ({ page }) => {
    await openAs(page, 'TECH')
    await page.goto('/dashboard')
    await expect(page.getByRole('button', { name: TEMPLATES.invoicesOverdue, exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Ausgangsrechnungen' })).toHaveCount(0)
  })
})
