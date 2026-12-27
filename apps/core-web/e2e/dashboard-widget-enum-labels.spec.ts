import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { mockSetupDone } from './utils/tenant-setup-mock'

const ORDERS = [
  { id: 'o1', order_number: 'WO-2026-0001', status: 'INTAKE', customer: { last_name: 'Huber' } },
  { id: 'o2', order_number: 'WO-2026-0002', status: 'INTAKE', customer: { last_name: 'Gruber' } },
  { id: 'o3', order_number: 'WO-2026-0003', status: 'IN_PROGRESS', customer: { last_name: 'Maier' } },
]

const WIDGETS = [
  { id: 'a1', name: 'Liste', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'list', createdAt: '2026-12-05T20:57:26.528Z' },
  { id: 'a2', name: 'Donut', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'donut', groupByField: 'status', createdAt: '2026-12-05T20:57:24.194Z' },
]

function ordersResponse(page: Page, rows: unknown[] = ORDERS) {
  const list = createMockListResponse(rows)
  return {
    ...list,
    meta: { ...list.meta, nextCursor: null, hasNextPage: false, scopeContextDigest: e2eActiveScopeContextDigest(page) },
  }
}

const PICKERL_WIDGET = { id: 'a3', name: 'Pickerl Liste', sourceKey: 'pickerl-due', sourceLabel: 'Pickerl fällig', href: '/vehicles/pickerl-due', displayType: 'list', createdAt: '2026-12-05T20:57:26.528Z' }
const PICKERL_ROWS = [{ id: 'v1', plate: 'W-PK05', pickerl_due: { status: 'DUE_SOON', due_month: '2026-08' } }]

async function openDashboardWithOrders(page: Page, options: { widgets?: unknown[]; pickerlRows?: unknown[] | ((url: URL) => unknown[]); billRows?: unknown[] | ((url: URL) => unknown[]); customerRows?: (url: URL) => unknown[]; salesOrderRows?: (url: URL) => unknown[]; orderRows?: unknown[]; invoiceRows?: unknown[] } = {}) {
  await mockSetupDone(page)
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill(json(createMockListResponse(options.customerRows?.(new URL(route.request().url())) ?? []))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) => route.fulfill(json(createMockListResponse(options.salesOrderRows?.(new URL(route.request().url())) ?? []))))
  for (const path of ['/api/vehicles', '/api/inventory']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) => route.fulfill(json(createMockListResponse(typeof options.billRows === 'function' ? options.billRows(new URL(route.request().url())) : (options.billRows ?? [])))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill(json({ count: 3, isCapped: false, scopeContextDigest: e2eActiveScopeContextDigest(page) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ordersResponse(page, options.orderRows)) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/capped-count'), (route) =>
    route.fulfill(json({ count: options.invoiceRows?.length ?? 0, isCapped: false, scopeContextDigest: e2eActiveScopeContextDigest(page) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), (route) => route.fulfill(json(ordersResponse(page, options.invoiceRows ?? []))))
  // The pointer still rests where the donut segment was, so the opened list prefetches the order row under it.
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop\/orders\/o\d(\?.*)?$/), (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()
    return route.fulfill(json(ORDERS.find((order) => order.id === id)))
  })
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

  test('AUT-2844 count widgets from filtered lists show the same count as the list', async ({ page }, testInfo) => {
    const metric = (id: string, name: string, sourceKey: string, sourceLabel: string, href: string) =>
      ({ id, name, sourceKey, sourceLabel, href, displayType: 'metric', metricCalculation: 'count', createdAt: '2026-12-05T20:57:26.528Z' })
    const widgets = [
      metric('c1', 'Rechnungen Lieferant', 'purchase-bills', 'Eingangsrechnungen', '/purchase-bills?filter_vendorId=v-1'),
      metric('c2', 'Aufträge offen', 'sales-orders', 'Kundenaufträge', '/sales-orders?filter_status=DRAFT,CONFIRMED,IN_PROGRESS,COMPLETED'),
      metric('c3', 'Aufträge Entwurf bestätigt', 'sales-orders', 'Kundenaufträge', '/sales-orders?filter_status=DRAFT,CONFIRMED'),
      metric('c4', 'Kunden gesperrt', 'customers', 'Kunden', '/customers?filter_restricted=true'),
      metric('c5', 'Pickerl 90 Tage', 'pickerl-due', 'Pickerl fällig', '/vehicles/pickerl-due?filter_window=90'),
    ]
    const rows = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, plate: `W-${prefix}${index}`, last_name: 'Kunde', type: 'PRIVATE', order_number: `${prefix}-${index}`, status: 'DRAFT', vendor_invoice_number: `${prefix}-${index}`, vendor: { name: 'Lieferant' } }))
    const errors = await openDashboardWithOrders(page, {
      widgets,
      billRows: (url) => (url.searchParams.get('vendorId') === 'v-1' ? rows(2, 'B') : []),
      salesOrderRows: (url) => (url.searchParams.get('status') === 'DRAFT,CONFIRMED' ? rows(2, 'S') : rows(5, 'O')),
      customerRows: (url) => (url.searchParams.get('restricted') === 'true' ? rows(1, 'K') : []),
      pickerlRows: (url) => (url.searchParams.get('window') === '90' ? rows(4, 'P') : []),
    })
    await expect(page.getByRole('heading', { name: 'Rechnungen Lieferant' })).toBeVisible()
    for (const [name, value] of [['Rechnungen Lieferant', '2'], ['Aufträge offen', '5'], ['Aufträge Entwurf bestätigt', '2'], ['Kunden gesperrt', '1'], ['Pickerl 90 Tage', '4']]) {
      await expect(page.getByRole('heading', { name }).locator('xpath=ancestor::div[contains(@class,"h-full")][1]').getByText(value, { exact: true })).toBeVisible()
    }
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-list-filter-counts-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('AUT-2844 a widget with a filter its source does not know says so instead of showing 0', async ({ page }, testInfo) => {
    const metric = { id: 'm3', name: 'Kunden mit Filter', sourceKey: 'customers', sourceLabel: 'Kunden', href: '/customers?filter_madeUpFilter=x', displayType: 'metric', metricCalculation: 'count', createdAt: '2026-12-05T20:57:26.528Z' }
    const errors = await openDashboardWithOrders(page, { widgets: [metric] })
    await expect(page.getByTestId('widget-unsupported-filter')).toHaveText('Filter wird hier nicht unterstützt: madeUpFilter')
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-widget-unsupported-filter-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})

const COMPANY = { id: 'c1', type: 'COMPANY', company_name: 'Leitner Bau GmbH', first_name: 'Sepp', last_name: 'Leitner' }
const PERSON = { id: 'c2', type: 'PRIVATE', company_name: null, first_name: 'Johanna', last_name: 'Huber' }
const listWidget = (id: string, name: string, sourceKey: string, href: string) =>
  ({ id, name, sourceKey, sourceLabel: name, href, displayType: 'list', createdAt: '2026-12-05T20:57:26.528Z' })

test.describe('AUT-2858 list widgets name customers like the lists (390px)', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  const noHorizontalOverflow = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

  test('WHEN four sources list company and private customers THEN full names, plate and appointment show without overflow', async ({ page }, testInfo) => {
    // Only formatted, never compared with today.
    const orderRows = [{ id: 'o1', order_number: 'WO-2026-0070', status: 'INTAKE', customer: PERSON, vehicle: { plate: 'W-123AB' }, scheduled_start_at: '2026-03-02T07:00:00.000Z' }]
    const errors = await openDashboardWithOrders(page, {
      widgets: [
        listWidget('n1', 'Aufträge', 'workshop-orders', '/workshop/orders'),
        listWidget('n2', 'Kunden', 'customers', '/customers'),
        listWidget('n3', 'Rechnungen', 'invoices', '/sales/invoices'),
        listWidget('n4', 'Kundenaufträge', 'sales-orders', '/sales-orders'),
      ],
      orderRows,
      customerRows: () => [{ ...COMPANY, email: 'buchhaltung-niederlassung@leitner-bau.example.test', address_city: 'Wiener Neudorf' }, PERSON],
      invoiceRows: [{ id: 'i1', invoice_number: 'RE-2026-0001', status: 'ISSUED', customer: COMPANY, outstanding_amount: '70.00', due_date: '2026-03-16T12:00:00.000Z' }],
      salesOrderRows: () => [{ id: 's1', order_number: 'KA-2026-0001', status: 'DRAFT', customer: COMPANY }],
    })
    await expect(page.getByRole('link', { name: /WO-2026-0070 · W-123AB · Johanna Huber · 02\.03\.2026, 08:00/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Leitner Bau GmbH · buchhaltung/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /RE-2026-0001 · Leitner Bau GmbH · offen .*70,00.* · fällig 16\.03\.2026/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /KA-2026-0001 · Leitner Bau GmbH/ })).toBeVisible()
    expect(await noHorizontalOverflow(page)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-list-widgets-customer-names-de-390', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN two customers share a last name THEN the "Kunde" donut keeps them apart', async ({ page }, testInfo) => {
    const orderRows = ['Johanna', 'Karl'].map((first_name, index) => ({ id: `o${index + 1}`, order_number: `WO-2026-000${index + 1}`, status: 'INTAKE', customer: { ...PERSON, id: `p${index}`, first_name } }))
    const errors = await openDashboardWithOrders(page, {
      widgets: [{ ...listWidget('n5', 'Aufträge je Kunde', 'workshop-orders', '/workshop/orders'), displayType: 'donut', groupByField: 'customer.last_name' }],
      orderRows,
    })
    await expect(page.locator('.recharts-pie-sector')).toHaveCount(2)
    await expect(page.getByText('Johanna Huber')).toBeVisible()
    await expect(page.getByText('Karl Huber')).toBeVisible()
    // The pie grows from a sliver: wait until the two halves fill the circle (each 170 wide at radius 85) before the screenshot.
    await expect.poll(async () => (await page.locator('.recharts-pie-sector').first().boundingBox())?.width ?? 0).toBeGreaterThan(160)
    expect(await noHorizontalOverflow(page)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-customer-donut-same-last-name-de-390', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
