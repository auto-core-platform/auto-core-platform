import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { DE_COMMON } from './helpers/de-common'
import vehiclesDe from '../../../locales/de/vehicles.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockGewaehrleistungDueRow } from './utils/gewaehrleistung-due-rows'
import { heightOf } from './utils/height-of'
import { createMockCreditNote, createMockListResponse, createMockStockTransfer } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { mockSetupStatus, routeSetupStatus, SETUP_STEP_IDS } from './utils/tenant-setup-mock'

/**
 * AUT-2865: the six lists that lacked „Zum Dashboard hinzufügen“ offer it, and the widget made from the filtered list
 * shows the number the list shows. All API calls are mocked.
 */

const BUTTON = DE_COMMON.dashboard.addToDashboard
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const byParam = <T extends Record<string, unknown>>(rows: T[], value: string | null, field: keyof T) =>
  value ? rows.filter((row) => value.split(',').includes(String(row[field]))) : rows

/** The other cards of the dashboard page, all empty. A list mock registered later wins for its own path. */
async function mockDashboardCards(page: Page) {
  // The setup checklist is not under test: nothing left to do, so it stays away.
  await routeSetupStatus(page, mockSetupStatus(SETUP_STEP_IDS))
  const empty = json(createMockListResponse([]))
  for (const path of ['/api/customers', '/api/inventory', '/api/vehicles', '/api/workshop/orders', '/api/vehicles/pickerl-due', '/api/vehicle-stock/gewaehrleistung-due']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(empty))
  }
  for (const path of ['/api/reports/workshop-kpi-targets', '/api/reports/workshop-kpis']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(null)))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
}

async function mockShell(page: Page) {
  const widgets: unknown[] = []
  await page.route(/.*\/api\/dashboard-widgets(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill(json({ data: widgets }))
    const created = { ...route.request().postDataJSON(), createdAt: new Date().toISOString() }
    widgets.push(created)
    await route.fulfill(json(created, 201))
  })
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/inventory/locations']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await mockScopeContextHandshake(page)
  await mockDashboardCards(page)
  // The role templates are not under test.
  await page.addInitScript(() => window.localStorage.setItem('acp:dashboard-widgets:e2e-test-user:defaults', '1'))
}

type ListCase = {
  key: string
  url: string
  /** Rows the filtered list shows; the mocks hold more, so an unfiltered widget would differ. */
  shown: number
  /** A filter the user sets on the page before adding the widget. */
  choose?: (page: Page) => Promise<unknown>
  mock: (page: Page) => Promise<unknown>
}

const INVOICES = ['DRAFT', 'DRAFT', 'PAID'].map((status, i) => ({
  id: `inv-${i}`,
  invoice_number: `RE-2026-000${i + 1}`,
  status,
  customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH', first_name: '', last_name: '' },
  date: '2026-03-01T10:00:00.000Z',
  due_date: '2026-03-15T10:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  items: [],
}))
const CREDIT_NOTES = ['DRAFT', 'DRAFT', 'FINALIZED'].map((status, i) => createMockCreditNote({ id: `cn-${i}`, status }))
const ESTIMATES = ['SENT', 'SENT', 'DECLINED'].map((status, i) => ({
  version_id: `ver-${i}`,
  estimate_number: `KV-2026-000${i + 1}`,
  version: 1,
  status,
  order_id: `order-${i}`,
  order_number: `WO-2026-000${i + 1}`,
  customer_id: 'cust-1',
  customer_name: 'Muster Karosserie GmbH',
  vehicle_plate: 'W-123AB',
  sent_at: '2026-10-02T08:00:00.000Z',
  created_at: '2026-10-01T12:00:00.000Z',
  valid_until: null,
  decided_at: null,
  total_gross: '1234.50',
}))
const TRANSFERS = ['REQUESTED', 'SHIPPED', 'COMPLETED'].map((status, i) =>
  createMockStockTransfer({ id: `tr-${i}`, transferNumber: `TR-2026-000${i + 1}`, status }),
)
const PICKERL = ['OVERDUE', 'OVERDUE', 'DUE_SOON'].map((status, i) => ({
  id: `v-${i}`,
  make: 'VW',
  model: 'Golf',
  plate: `W-PK0${i}`,
  customer: { first_name: 'A', last_name: 'B', type: 'PRIVATE' },
  pickerl_due: { status, due_month: '2026-08', last_inspected_on: null, rule_id: 'm1-legacy-pre-2027', warnings: [] },
}))
const WARRANTY = [0, 1, 2].map((i) => ({ ...mockGewaehrleistungDueRow(i), stand: i === 2 ? 'OPEN' : 'DONE' }))

const cursorCase = <T extends Record<string, unknown>>(page: Page, path: string, rows: T[], param = 'status', field: keyof T = 'status') =>
  mockCursorList(page, { path, rows, filterRows: (all, params) => byParam(all, params.get(param), field) })

const LISTS: ListCase[] = [
  { key: 'invoices', url: '/sales/invoices?filter_status=DRAFT', shown: 2, mock: (page) => cursorCase(page, '/api/sales/invoices', INVOICES) },
  { key: 'credit-notes', url: '/finance/credit-notes?filter_status=DRAFT', shown: 2, mock: (page) => cursorCase(page, '/api/credit-notes', CREDIT_NOTES) },
  { key: 'estimates', url: '/workshop/estimates?status=SENT', shown: 2, mock: (page) => cursorCase(page, '/api/workshop/estimates', ESTIMATES) },
  {
    key: 'gewaehrleistung-due',
    url: '/vehicles/gewaehrleistung-due',
    shown: 2,
    choose: (page) => page.getByLabel(vehiclesDe.followUp.filterAria).selectOption('DONE'),
    mock: (page) => cursorCase(page, '/api/vehicle-stock/gewaehrleistung-due', WARRANTY, 'followUpStand', 'stand'),
  },
  {
    key: 'pickerl-due',
    url: '/vehicles/pickerl-due?filter_status=OVERDUE',
    shown: 2,
    mock: (page) =>
      page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) => {
        const rows = byParam(PICKERL.map((row) => ({ ...row, status: row.pickerl_due.status })), new URL(route.request().url()).searchParams.get('status'), 'status')
        return route.fulfill(json(createMockListResponse(rows, rows.length)))
      }),
  },
  {
    // Without a status the transfer list shows the open ones only.
    key: 'stock-transfers',
    url: '/stock-transfers',
    shown: 2,
    mock: async (page) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill(json({ count: 0 })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => route.fulfill(json(TRANSFERS)))
    },
  },
]

const attach = async (page: Page, testInfo: TestInfo, name: string) => {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

/** Only the widget grid: the other dashboard cards are not the evidence. */
const attachWidgets = async (page: Page, testInfo: TestInfo, name: string) => {
  await testInfo.attach(name, { body: await page.locator('.dashboard-widgets-grid').screenshot(), contentType: 'image/png' })
}

const rows = (page: Page) => page.locator('[data-table-row="true"]:visible')

/** Clicks the list's button and saves a count widget. */
async function addCountWidget(page: Page) {
  await page.getByRole('button', { name: BUTTON, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(DE_COMMON.dashboard.displayType).click()
  await page.getByRole('option', { name: DE_COMMON.dashboard.displayMetric }).click()
  await dialog.getByRole('button', { name: BUTTON, exact: true }).click()
  await expect(page.getByText(DE_COMMON.dashboard.widgetAdded)).toBeVisible()
}

/** In-app navigation: the permission override and the stored widgets stay as they are. */
async function openDashboard(page: Page) {
  await page.goto('/dashboard')
  await expect(page.locator('.dashboard-widgets-grid')).toBeVisible()
}

const metric = (page: Page) => page.locator('.dashboard-widgets-grid .text-4xl')

test.use({ viewport: { width: 375, height: 812 } })

for (const { key, url, shown, choose, mock } of LISTS) {
  test(`AUT-2865 WHEN the filtered ${key} list becomes a widget THEN it shows the list's number`, async ({ page }, testInfo) => {
    await mockShell(page)
    await mock(page)
    await page.goto(url)
    await choose?.(page)
    await expect(rows(page)).toHaveCount(shown)
    const button = page.getByRole('button', { name: BUTTON, exact: true })
    await expect.poll(heightOf(button)).toBeGreaterThanOrEqual(44)
    await expectNoPageScroll(page)
    await attach(page, testInfo, `aut-2865-${key}-list-button-de-375`)

    await addCountWidget(page)
    await openDashboard(page)
    await expect(metric(page)).toHaveText(`${shown}`)
    await attachWidgets(page, testInfo, `aut-2865-${key}-widget-count-de-375`)
  })
}

test('AUT-2865 WHEN the filtered list is empty THEN the widget shows 0', async ({ page }, testInfo) => {
  await mockShell(page)
  await cursorCase(page, '/api/credit-notes', CREDIT_NOTES)
  await page.goto('/finance/credit-notes?filter_status=VOID')
  await expect(rows(page)).toHaveCount(0)
  await addCountWidget(page)
  await openDashboard(page)
  await expect(metric(page)).toHaveText('0')
  await attachWidgets(page, testInfo, 'aut-2865-credit-notes-widget-empty-de-375')
})

test('AUT-2865 WHEN the widget data fails to load THEN the card shows the error with retry, never a number', async ({ page }, testInfo) => {
  await mockShell(page)
  const requests = await cursorCase(page, '/api/workshop/estimates', ESTIMATES)
  await page.goto('/workshop/estimates?status=SENT')
  await expect(rows(page)).toHaveCount(2)
  await addCountWidget(page)
  requests.failList = true
  await openDashboard(page)
  await expect(page.getByText(DE_COMMON.dashboard.loadWidgetFailed)).toBeVisible()
  await expect(metric(page)).toHaveCount(0)
  await attachWidgets(page, testInfo, 'aut-2865-estimates-widget-error-de-375')
})

test('AUT-2865 WHEN the member may not read invoices THEN the invoice list offers no dashboard button', async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(['customer.read'])))
  await mockShell(page)
  await cursorCase(page, '/api/sales/invoices', INVOICES)
  await page.goto('/sales/invoices')
  await expect(rows(page)).toHaveCount(3)
  await expect(page.getByRole('button', { name: BUTTON, exact: true })).toHaveCount(0)
  await attach(page, testInfo, 'aut-2865-invoices-no-permission-de-375')
})
