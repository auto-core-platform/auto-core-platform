import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { expectNoPageScroll } from './utils/phone-layout'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import deAgent from '../../../locales/de/agent.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-2457: the same thing has the same name in sidebar, page title, tabs, Cmd+K and mobile bar. */
const PALETTE_PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…'
const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 375, height: 812 }
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const backlog = {
  total: 2,
  sales_order_total: 1,
  workshop_order_total: 1,
  sales_orders: [{ id: 'so-4', order_number: 'SO-2026-4', customer_name: 'Muster GmbH', completed_at: '2026-03-01T10:00:00.000Z' }],
  workshop_orders: [{ id: 'wo-5', order_number: 'WO-2026-0005', customer_name: 'Eva Test', completed_at: '2026-03-02T10:00:00.000Z' }],
}

async function mockShell(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
}

async function openInvoices(page: Page, body: object = backlog) {
  await mockShell(page)
  await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), (route) => route.fulfill(json(body)))
  await page.goto('/sales/invoices')
  await expect(page.getByRole('heading', { level: 1, name: deSales.invoices.list.title })).toBeVisible()
}

test.describe('AUT-2457 invoices: Verkaufsrechnungen everywhere', () => {
  test('WHEN the invoices page opens from the sidebar THEN sidebar, H1 and Cmd+K read Verkaufsrechnungen (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize(DESKTOP)
    await mockShell(page)
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), (route) => route.fulfill(json({ ...backlog, total: 0 })))
    await page.goto('/sales/invoices')
    await expect(page.getByRole('heading', { level: 1, name: 'Verkaufsrechnungen' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: 'Verkaufsrechnungen' })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder(PALETTE_PLACEHOLDER).fill('Verkaufsrechnungen')
    await expect(page.getByRole('option', { name: /Verkaufsrechnungen/ }).first()).toBeVisible()
    await testInfo.attach('terms-invoices-sidebar-h1-cmdk-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Cmd+K opens Verkaufsrechnungen from another page THEN the invoices page loads (renaming keeps navigation)', async ({ page }, testInfo) => {
    await page.setViewportSize(DESKTOP)
    await mockShell(page)
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' })
    await mockCursorList(page, { path: '/api/workshop/orders', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), (route) => route.fulfill(json({ ...backlog, total: 0 })))
    await page.goto('/workshop/orders')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder(PALETTE_PLACEHOLDER).fill('Verkaufsrechnungen')
    await page.getByRole('option', { name: /Verkaufsrechnungen/ }).first().click()
    await expect(page).toHaveURL(/\/sales\/invoices$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Verkaufsrechnungen' })).toBeVisible()
    await testInfo.attach('terms-invoices-cmdk-navigation-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const [name, viewport] of [['375', PHONE], ['1280', DESKTOP]] as const) {
    test(`WHEN /sales/invoices opens THEN the invoice list tab is active and Abzurechnen (2) stays reachable (${name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await openInvoices(page)
      await expect(page.getByTestId('invoice-tab-list')).toHaveAttribute('data-state', 'active')
      await expect(page.getByTestId('invoice-tab-backlog')).toHaveText('Abzurechnen (2)')
      await expect(page.getByTestId('invoice-backlog')).toHaveCount(0)
      await expect(page.getByPlaceholder(deSales.invoices.list.searchPlaceholder)).toBeVisible()
      if (name === '375') expect((await page.getByTestId('invoice-tab-backlog').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      await testInfo.attach(`terms-invoices-default-list-tab-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByTestId('invoice-tab-backlog').click()
      await expect(page.getByTestId('invoice-tab-backlog')).toHaveAttribute('data-state', 'active')
      await expect(page.getByTestId('invoice-backlog')).toBeVisible()
      await expect(page.getByTestId('invoice-backlog-row-SO-2026-4')).toBeVisible()
      await testInfo.attach(`terms-invoices-backlog-tab-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN no order waits for an invoice THEN the list shows without tabs', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await openInvoices(page, { ...backlog, total: 0, sales_orders: [], workshop_orders: [] })
    await expect(page.getByTestId('invoice-view-tabs')).toHaveCount(0)
    await expect(page.getByPlaceholder(deSales.invoices.list.searchPlaceholder)).toBeVisible()
    await testInfo.attach('terms-invoices-no-backlog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the backlog cannot load THEN the error with retry shows above the list', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await mockShell(page)
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), (route) =>
      route.fulfill({ status: 400, contentType: 'application/json', body: '{}' }),
    )
    await page.goto('/sales/invoices')
    await expect(page.getByTestId('invoice-backlog-error')).toBeVisible()
    await expect(page.getByPlaceholder(deSales.invoices.list.searchPlaceholder)).toBeVisible()
    await testInfo.attach('terms-invoices-backlog-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the phone bar shows the workshop destination THEN it reads Werkstatt', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await mockShell(page)
    await mockCursorList(page, { path: '/api/workshop/orders', rows: [] })
    await page.goto('/workshop/orders')
    const link = page.getByRole('link', { name: deNav.phoneNav.orders, exact: true })
    await expect(link).toBeVisible()
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await expectNoPageScroll(page)
    await testInfo.attach('terms-phone-bar-workshop-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-2457 workshop orders, supervision, Pickerl, Teilebedarf', () => {
  test('WHEN /workshop/orders opens at 1280px THEN the estimate column reads Kostenvoranschlag', async ({ page }, testInfo) => {
    await page.setViewportSize(DESKTOP)
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
    const order = { ...createMockWorkshopOrder({ id: 'o-1', order_number: 'WO-TERM-1', status: 'SCHEDULED' }), estimateState: 'APPROVED' }
    await mockCursorList(page, { path: '/api/workshop/orders', rows: [order] as never[] })
    await page.goto('/workshop/orders')
    await expect(page.getByRole('columnheader', { name: deWorkshop.orders.list.columns.estimate })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'KVA', exact: true })).toHaveCount(0)
    await testInfo.attach('terms-workshop-estimate-column-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN /agent/supervision opens THEN the tab is Simulierte Läufe and never Entscheidungs-Schatten', async ({ page }, testInfo) => {
    await page.setViewportSize(DESKTOP)
    await mockShell(page)
    for (const path of ['/api/agent-supervision/triage', '/api/agent-proposals', '/api/agent-actions', '/api/decision-shadow-logs']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json({ data: [], nextCursor: null, next_cursor: null })))
    }
    await page.goto('/agent/supervision')
    await expect(page.getByTestId('tab-decision-shadow')).toHaveText(deAgent.tabs.decisionShadow)
    await expect(page.getByTestId('tab-decision-shadow')).toHaveText('Simulierte Läufe')
    await expect(page.getByText('Entscheidungs-Schatten')).toHaveCount(0)
    await testInfo.attach('terms-supervision-tab-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN /vehicles/pickerl-due lists unknown vehicles THEN the action reads Daten ergänzen (375)', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) => {
      if (route.request().url().includes('/export')) return route.continue()
      const unknown = new URL(route.request().url()).searchParams.get('status') === 'UNKNOWN'
      const item = {
        id: unknown ? 'v-unknown' : 'v-due',
        make: 'VW',
        model: 'Golf',
        plate: unknown ? 'W-UNBEKANNT-1' : 'W-FAELLIG-1',
        customer: { first_name: 'Max', last_name: 'Mustermann', type: 'PRIVATE' },
        pickerl_due: unknown ? { status: 'UNKNOWN', due_month: null, warnings: [] } : { status: 'OVERDUE', due_month: '2025-01', warnings: [] },
      }
      return route.fulfill(json({ data: [item], meta: { total: unknown ? 17 : 1, page: 1, pageSize: 25, pageCount: 1 } }))
    })
    await page.goto('/vehicles/pickerl-due')
    const action = page.getByRole('button', { name: 'Daten ergänzen' })
    await expect(action).toBeVisible()
    await expect(page.getByRole('button', { name: deVehicles.pickerlDue.unknownHintAction })).toBeVisible()
    await expect(page.getByText('Nachpflegen')).toHaveCount(0)
    expect((await action.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('terms-pickerl-daten-ergaenzen-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the Teilebedarf page opens THEN the heading and the button leading to it share one name', async ({ page }, testInfo) => {
    await page.setViewportSize(DESKTOP)
    await mockShell(page)
    await ensureDefaultScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) => route.fulfill(json(createMockListResponse([]))))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([]))))
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [] })
    await page.goto('/purchase-orders')
    await page.getByRole('main').getByRole('link', { name: deFinance.purchaseOrders.list.shortages }).click()
    await expect(page).toHaveURL(/\/purchase-orders\/shortages$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Teilebedarf' })).toBeVisible()
    await expect(page.getByText('Offene Teileanforderungen')).toHaveCount(0)
    await expect(page).toHaveTitle(/^Teilebedarf - /)
    await testInfo.attach('terms-teilebedarf-heading-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Cmd+K searches the parts shortage page THEN it is Teilebedarf bestellen and never Fehlteile', async ({ page }, testInfo) => {
    await page.setViewportSize(DESKTOP)
    await mockShell(page)
    await ensureDefaultScopeContextHandshake(page)
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) => route.fulfill(json(createMockListResponse([]))))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([]))))
    await page.goto('/purchase-orders')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder(PALETTE_PLACEHOLDER).fill('Teilebedarf')
    const option = page.getByRole('option', { name: /Teilebedarf bestellen/ })
    await expect(option).toBeVisible()
    await expect(page.getByRole('option', { name: /Fehlteile/ })).toHaveCount(0)
    await testInfo.attach('terms-teilebedarf-cmdk-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await option.click()
    await expect(page).toHaveURL(/\/purchase-orders\/shortages$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Teilebedarf' })).toBeVisible()
  })
})
