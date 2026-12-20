import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const ORDERS = [
  { id: 'o1', order_number: 'WO-2026-0001', status: 'INTAKE', customer: { last_name: 'Huber' } },
  { id: 'o2', order_number: 'WO-2026-0002', status: 'INTAKE', customer: { last_name: 'Gruber' } },
  { id: 'o3', order_number: 'WO-2026-0003', status: 'IN_PROGRESS', customer: { last_name: 'Maier' } },
]

const WIDGETS = [
  { id: 'a1', name: 'Liste', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'list', createdAt: '2026-12-05T20:57:26.528Z' },
  { id: 'a2', name: 'Donut', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'donut', groupByField: 'status', createdAt: '2026-12-05T20:57:24.194Z' },
]

function ordersResponse(page: Page) {
  const list = createMockListResponse(ORDERS)
  return {
    ...list,
    meta: { ...list.meta, nextCursor: null, hasNextPage: false, scopeContextDigest: e2eActiveScopeContextDigest(page) },
  }
}

const PICKERL_WIDGET = { id: 'a3', name: 'Pickerl Liste', sourceKey: 'pickerl-due', sourceLabel: 'Pickerl fällig', href: '/vehicles/pickerl-due', displayType: 'list', createdAt: '2026-12-05T20:57:26.528Z' }
const PICKERL_ROWS = [{ id: 'v1', plate: 'W-PK05', pickerl_due: { status: 'DUE_SOON', due_month: '2026-08' } }]

async function openDashboardWithOrders(page: Page, options: { widgets?: unknown[]; pickerlRows?: unknown[] | ((url: URL) => unknown[]); billRows?: unknown[] } = {}) {
  const errors = trackErrors(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: options.widgets ?? WIDGETS }) }),
  )
  // The other dashboard tiles and the shell call these endpoints; answer them so the flow has no unrelated network errors.
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/gewaehrleistung-due'), (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 25, pageCount: 0 } })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) => route.fulfill(json(createMockListResponse(typeof options.pickerlRows === 'function' ? options.pickerlRows(new URL(route.request().url())) : (options.pickerlRows ?? [])))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)))
  // The onboarding checklist asks each list for one row (AUT-1259); an empty tenant keeps the card, which is not under test here.
  for (const path of ['/api/customers', '/api/vehicles', '/api/inventory']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) => route.fulfill(json(createMockListResponse(options.billRows ?? []))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill(json({ count: 3, isCapped: false, scopeContextDigest: e2eActiveScopeContextDigest(page) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ordersResponse(page)) }),
  )
  await page.goto('/dashboard')
  await page.waitForLoadState('networkidle')
  return errors
}

test.describe('AUT-1254 dashboard widgets show status labels, not codes', () => {

  test('clicking a donut segment still filters the list with the status code', async ({ page }, testInfo) => {
    const errors = await openDashboardWithOrders(page)
    await page.locator('.recharts-pie-sector').first().click()
    await expect(page).toHaveURL(/\/workshop\/orders\?.*filter_status=INTAKE/)
    await expect(page.getByText('WO-2026-0001')).toBeVisible()
    await expect(page.getByText('WO-2026-0002')).toBeVisible()
    await expect(page.getByText('Annahme').first()).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-donut-click-filtered-list', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('pickerl list widget shows the due month as MM/JJJJ (AUT-1816)', async ({ page }, testInfo) => {
    const errors = await openDashboardWithOrders(page, { widgets: [PICKERL_WIDGET], pickerlRows: PICKERL_ROWS })
    await expect(page.getByText('08/2026').first()).toBeVisible()
    await expect(page.getByText('2026-08')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-pickerl-widget-due-month-de', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('AUT-2336 pickerl widgets show vehicle, customer, status and month, and the donut counts like the list', async ({ page }, testInfo) => {
    const rows = [
      { id: 'v1', tenant_id: 'tenant-secret', plate: 'W-PK05', make: 'VW', model: 'Golf', customer: { id: 'c1', tenant_id: 'tenant-secret', type: 'PRIVATE', first_name: 'Demo', last_name: 'Kunde', block_level: 'NONE' }, pickerl_due: { status: 'DUE_SOON', due_month: '2026-08' } },
      { id: 'v2', plate: 'W-PK06', make: 'Audi', model: 'A4', customer: null },
    ]
    const donut = { ...PICKERL_WIDGET, id: 'a4', name: 'Pickerl nach Status', displayType: 'donut', groupByField: 'status' }
    const errors = await openDashboardWithOrders(page, { widgets: [PICKERL_WIDGET, donut], pickerlRows: rows })
    await expect(page.getByText('W-PK05 · VW Golf · Demo Kunde · Bald fällig · 08/2026')).toBeVisible()
    await expect(page.getByText('W-PK06 · Audi A4 · Unbekannt')).toBeVisible()
    await expect(page.getByText('tenant-secret')).toHaveCount(0)
    await expect(page.getByText('"id"')).toHaveCount(0)
    await expect(page.locator('.recharts-pie-sector')).toHaveCount(2)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-pickerl-widget-list-and-donut-de', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('AUT-2336 clicking the "Bald fällig" segment of the pickerl donut opens the pickerl list filtered by that status', async ({ page }, testInfo) => {
    const due = { id: 'v1', plate: 'W-PK05', make: 'VW', model: 'Golf', customer: null, pickerl_due: { status: 'DUE_SOON', due_month: '2026-08' } }
    const unknown = { id: 'v2', plate: 'W-PK06', make: 'Audi', model: 'A4', customer: null }
    // Like the API: a status param narrows the rows; without one, vehicles without Pickerl data stay out.
    const pickerlRows = (url: URL) => {
      const status = url.searchParams.get('status')
      if (status) return [due, unknown].filter((row) => ((row as typeof due).pickerl_due?.status ?? 'UNKNOWN') === status)
      return [due]
    }
    const donut = { ...PICKERL_WIDGET, id: 'a4', name: 'Pickerl nach Status', displayType: 'donut', groupByField: 'status' }
    const errors = await openDashboardWithOrders(page, { widgets: [donut], pickerlRows })
    await expect(page.locator('.recharts-pie-sector')).toHaveCount(1)
    await page.locator('.recharts-pie-sector').first().click()
    await expect(page).toHaveURL(/\/vehicles\/pickerl-due\?.*filter_status=DUE_SOON/)
    await expect(page.getByText('W-PK05')).toBeVisible()
    await expect(page.getByText('W-PK06')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-pickerl-donut-click-filtered-list-de', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  const BILL_WIDGET = { id: 'b1', name: 'Offene Eingangsrechnungen', sourceKey: 'purchase-bills', sourceLabel: 'Eingangsrechnungen', href: '/purchase-bills', displayType: 'list', createdAt: '2026-12-05T20:57:26.528Z' }
  const bill = (id: string, status: string) => ({ id, vendor_invoice_number: `ER-${id}`, vendor: { name: 'Lieferant' }, status })

  for (const viewport of [{ name: '375', width: 375, height: 800 }, { name: '1280', width: 1280, height: 900 }]) {
    test(`AUT-2691 bills with the same status show no status per row (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const errors = await openDashboardWithOrders(page, { widgets: [BILL_WIDGET], billRows: [bill('1', 'POSTED'), bill('2', 'POSTED')] })
      await expect(page.getByText('ER-1 · Lieferant', { exact: true })).toBeVisible()
      await expect(page.getByText('ER-2 · Lieferant', { exact: true })).toBeVisible()
      await expect(page.getByText('Gebucht')).toHaveCount(0)
      expect(errors).toEqual([])
      await testInfo.attach(`dashboard-bills-same-status-hidden-de-${viewport.name}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test(`AUT-2691 bills with different status show the status per row (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const errors = await openDashboardWithOrders(page, { widgets: [BILL_WIDGET], billRows: [bill('1', 'POSTED'), bill('2', 'DRAFT')] })
      await expect(page.getByText('ER-1 · Lieferant · Gebucht', { exact: true })).toBeVisible()
      await expect(page.getByText('ER-2 · Lieferant · Entwurf', { exact: true })).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach(`dashboard-bills-different-status-shown-de-${viewport.name}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test(`AUT-2691 a count widget has no caption repeating its title (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const metric = { id: 'm1', name: 'Eingangsrechnungen gesamt', sourceKey: 'purchase-bills', sourceLabel: 'Eingangsrechnungen', href: '/purchase-bills', displayType: 'metric', metricCalculation: 'count', createdAt: '2026-12-05T20:57:26.528Z' }
      const errors = await openDashboardWithOrders(page, { widgets: [metric], billRows: [bill('1', 'POSTED')] })
      await expect(page.getByRole('heading', { name: 'Eingangsrechnungen gesamt' })).toBeVisible()
      const card = page.locator('[data-slot="card"]').filter({ has: page.getByRole('heading', { name: 'Eingangsrechnungen gesamt' }) })
      await expect(card.getByText('Eingangsrechnungen', { exact: true })).toHaveCount(0)
      expect(errors).toEqual([])
      await testInfo.attach(`dashboard-metric-no-repeated-caption-de-${viewport.name}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('AUT-2844 a count widget from the overdue bills list asks the API with the list filters and shows its count', async ({ page }, testInfo) => {
    const metric = { id: 'm2', name: 'Überfällige Eingangsrechnungen', sourceKey: 'purchase-bills', sourceLabel: 'Eingangsrechnungen', href: '/purchase-bills?filter_status=POSTED&filter_due=overdue', displayType: 'metric', metricCalculation: 'count', createdAt: '2026-12-05T20:57:26.528Z' }
    const billUrls: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/api/purchase-invoices')) billUrls.push(request.url())
    })
    const errors = await openDashboardWithOrders(page, { widgets: [metric], billRows: [bill('1', 'POSTED')] })
    await expect(page.getByRole('heading', { name: 'Überfällige Eingangsrechnungen' })).toBeVisible()
    await expect(page.getByRole('button', { name: '1', exact: true })).toBeVisible()
    expect(billUrls.some((url) => url.includes('status=POSTED') && url.includes('due=overdue'))).toBe(true)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-bills-overdue-count-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('AUT-2844 a widget with a filter its source does not know says so instead of showing 0', async ({ page }, testInfo) => {
    const metric = { id: 'm3', name: 'Kunden mit Filter', sourceKey: 'customers', sourceLabel: 'Kunden', href: '/customers?filter_madeUpFilter=x', displayType: 'metric', metricCalculation: 'count', createdAt: '2026-12-05T20:57:26.528Z' }
    const errors = await openDashboardWithOrders(page, { widgets: [metric] })
    await expect(page.getByTestId('widget-unsupported-filter')).toHaveText('Filter wird hier nicht unterstützt: madeUpFilter')
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-widget-unsupported-filter-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
