import { test, expect, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectBrowserErrors, KPI_SITE, kpiReport, mockWorkshopKpiApi } from './fixtures/workshop-kpi'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockListResponse } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { heightOf } from './utils/height-of'
import { settledBoxes } from './utils/settled-boxes'
import commonDe from '../../../locales/de/common.json' with { type: 'json' }
import financeDe from '../../../locales/de/finance.json' with { type: 'json' }
import commonEn from '../../../locales/en/common.json' with { type: 'json' }
import { mockSetupStatus, routeSetupStatus, SETUP_STEP_IDS } from './utils/tenant-setup-mock'

/** AUT-2862: revenue, receivables and the workshop figures of every site on the dashboard. All API calls are mocked. */

const GRAZ = { ...KPI_SITE, id: 'e2e-site-graz', code: 'GRZ', name: 'Graz' }

const period = (from: string, to: string, total: string, labor: string, parts: string, vehicles: string) => ({
  from, to, total, labor, parts, vehicles, other: '0.00',
})
const REVENUE = {
  siteCount: 2,
  current: period('2026-12-01', '2026-12-06', '96500.00', '38822.40', '21677.60', '36000.00'),
  previous: period('2026-11-01', '2026-11-06', '81000.00', '35000.00', '18000.00', '28000.00'),
}
const ZERO = period('2026-12-01', '2026-12-06', '0.00', '0.00', '0.00', '0.00')
const SUMMARY = {
  referenceDate: '2026-12-06', totalOutstanding: '214870.55', totalOverdue: '105224.16', invoiceCount: 61,
  nonEurInvoiceCount: 0, totalCustomerCredit: '0.00', creditInvoiceCount: 0, buckets: [],
}

const OVERDUE_ROW = {
  id: 'invoice-1', invoiceNumber: 'RE-1001', status: 'ISSUED', invoiceDate: '2026-10-01', dueDate: '2026-10-15',
  customerId: '11111111-1111-4111-8111-111111111111', customerName: 'Muster GmbH', customerType: 'COMPANY',
  legalEntityId: 'entity-1', legalEntityName: 'Default Workshop', siteId: KPI_SITE.id, siteName: KPI_SITE.name, currency: 'EUR',
  gross: '105224.16', credited: '0.00', paid: '0.00', outstanding: '105224.16', daysOverdue: 52, bucket: 'DAYS_31_60',
  lastPaymentDate: null, paymentUnderReview: false, overpayment: false, customerCredit: '0.00',
}

/** The other dashboard cards and lists answer empty: they are not under test here. */
async function mockDashboardRest(page: Page) {
  // The setup checklist is not under test: nothing left to do, so it stays away.
  await routeSetupStatus(page, mockSetupStatus(SETUP_STEP_IDS))
  const emptyList = { data: [], meta: { total: 0 } }
  const answers: Array<[string, unknown]> = [
    ['/api/dashboard-widgets', { data: [], defaultsOffered: true }],
    ['/api/vehicle-stock/reports/stock-age', { ...emptyList, summary: { over_90_count: 0, over_90_cost_basis: '0.00' } }],
    ['/api/vehicles/pickerl-due', emptyList],
    ['/api/reports/workshop-kpi-targets', null],
    ['/api/customers', emptyList],
    ['/api/vehicles', emptyList],
    ['/api/inventory', emptyList],
    ['/api/finance/receivables/customers', createMockListResponse([])],
  ]
  for (const [path, body] of answers) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
  }
  // The sidebar badge of the desktop widths.
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }))
  // After the drilldown the pointer rests on the first open item, which prefetches its invoice.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${OVERDUE_ROW.id}`), (route) => route.fulfill({ status: 404, json: {} }))
  await mockCursorList(page, { path: '/api/vehicle-stock/gewaehrleistung-due', rows: [] })
  await mockCursorList(page, { path: '/api/workshop/orders', rows: [] })
}

type Options = { revenue?: object; summary?: object; fail?: boolean; permissions?: string[]; language?: 'en' }

async function openDashboard(page: Page, width: number, options: Options = {}) {
  await page.setViewportSize({ width, height: 900 })
  if (options.permissions) {
    await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), options.permissions)
  }
  if (options.language) await page.addInitScript((l) => window.localStorage.setItem('acp:ui-language', l), options.language)
  const requested: string[] = []
  page.on('request', (request) => requested.push(request.url()))
  await ensureDefaultScopeContextHandshake(page)
  // Registered first: the mocks below win over these.
  await mockDashboardRest(page)
  await mockWorkshopKpiApi(page, [])
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [KPI_SITE, GRAZ] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => {
    const q = new URL(route.request().url()).searchParams
    const report = kpiReport(q.get('from')!, q.get('to')!, 'mechanic')
    const utilisation_percent = q.get('siteId') === GRAZ.id ? '70.50' : '82.60'
    return route.fulfill({ json: { ...report, totals: { ...report.totals, utilisation_percent } } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/dashboard-revenue'), (route) =>
    options.fail ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: options.revenue ?? REVENUE }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/deposits'), (route) => route.fulfill({ json: { items: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) =>
    options.fail ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: options.summary ?? SUMMARY }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables'), (route) =>
    route.fulfill({ json: createMockListResponse([OVERDUE_ROW]) }),
  )
  await page.goto('/dashboard')
  return requested
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // A viewport as tall as the page: a full-page shot would paint the fixed bottom bar across the cards.
  const { width } = page.viewportSize()!
  await page.setViewportSize({ width, height: await page.evaluate(() => document.documentElement.scrollHeight) })
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const width of [375, 1280]) {
  test(`owner sees revenue, receivables and both sites side by side at ${width}px`, async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await openDashboard(page, width)

    await expect(page.getByTestId('revenue-total')).toContainText('96.500,00')
    await expect(page.getByTestId('revenue-labor')).toContainText('38.822,40')
    await expect(page.getByTestId('revenue-labor')).toContainText('35.000,00')
    await expect(page.getByTestId('revenue-vehicles')).toContainText('36.000,00')
    await expect(page.getByTestId('revenue-vehicles')).toContainText('28.000,00')
    await expect(page.getByTestId('receivables-overdue')).toContainText('105.224,16')
    const sites = page.getByTestId('workshop-site-column')
    await expect(sites.nth(0)).toContainText('82,6')
    await expect(sites.nth(1)).toContainText('70,5')
    const boxes = await settledBoxes(page, { first: sites.nth(0), second: sites.nth(1) })
    expect(boxes.second.y).toBe(boxes.first.y)
    await expect.poll(heightOf(page.getByTestId('receivables-overdue'))).toBeGreaterThanOrEqual(44)
    await attach(page, testInfo, `aut2862-dashboard-management-de-${width}`)
    expect(errors).toEqual([])
  })
}

test('the overdue amount leads to the overdue open items', async ({ page }, testInfo) => {
  await openDashboard(page, 1280)
  await page.getByTestId('receivables-overdue').click()

  await expect(page).toHaveURL(/\/finance\/receivables\?overdueOnly=true/)
  await expect(page.getByRole('button', { name: financeDe.receivables.filters.overdueOnly, pressed: true })).toBeVisible()
  await expect(page.getByText(OVERDUE_ROW.invoiceNumber).first()).toBeVisible()
  await attach(page, testInfo, 'aut2862-receivables-overdue-drilldown-de-1280')
})

test('English texts on the management cards', async ({ page }, testInfo) => {
  await openDashboard(page, 1280, { language: 'en' })

  await expect(page.getByRole('heading', { name: commonEn.dashboard.revenue.title })).toBeVisible()
  await expect(page.getByText(commonEn.dashboard.sites.title)).toBeVisible()
  await expect(page.getByTestId('receivables-overdue')).toContainText(commonEn.dashboard.receivables.overdue)
  await attach(page, testInfo, 'aut2862-dashboard-management-en-1280')
})

test('empty month and nothing open are named', async ({ page }, testInfo) => {
  await openDashboard(page, 375, {
    revenue: { siteCount: 2, current: ZERO, previous: ZERO },
    summary: { ...SUMMARY, invoiceCount: 0, totalOutstanding: '0.00', totalOverdue: '0.00' },
  })

  await expect(page.getByText(commonDe.dashboard.revenue.empty)).toBeVisible()
  await expect(page.getByText(commonDe.dashboard.receivables.empty)).toBeVisible()
  await attach(page, testInfo, 'aut2862-dashboard-empty-de-375')
})

test('failed amounts show a retry instead of zero', async ({ page }, testInfo) => {
  await openDashboard(page, 375, { fail: true })

  for (const id of ['dashboard-revenue', 'dashboard-receivables']) {
    await expect(page.getByTestId(id).getByRole('button', { name: commonDe.dashboard.retry })).toBeVisible()
    await expect(page.getByTestId(id).getByText('€')).toHaveCount(0)
  }
  await attach(page, testInfo, 'aut2862-dashboard-error-de-375')
})

test('without the finance rights no amounts are shown or requested', async ({ page }, testInfo) => {
  const requested = await openDashboard(page, 375, { permissions: ['report.workshop_kpi.read', 'workshop.order.read'] })

  await expect(page.getByTestId('workshop-site-column')).toHaveCount(2)
  await expect(page.getByTestId('workshop-site-column').first()).toContainText('82,6')
  await expect(page.getByTestId('dashboard-revenue')).toHaveCount(0)
  await expect(page.getByTestId('dashboard-receivables')).toHaveCount(0)
  await expect(page.getByTestId('dashboard-workshop-sites').getByText('€')).toHaveCount(0)
  expect(requested.filter((url) => /dashboard-revenue|receivables\/summary/.test(url))).toEqual([])
  await attach(page, testInfo, 'aut2862-dashboard-no-finance-rights-de-375')
})
