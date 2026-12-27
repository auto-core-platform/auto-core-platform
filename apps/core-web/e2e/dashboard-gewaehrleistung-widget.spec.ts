import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockGewaehrleistungDueRow } from './utils/gewaehrleistung-due-rows'
import { createMockListResponse } from './utils/mock-factories'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors, type ExpectedApiError } from './utils/track-errors'
import { mockSetupDone } from './utils/tenant-setup-mock'

/** AUT-2859: the warranty-due list widget shows day and vehicle, never a raw timestamp. API calls are mocked. */

const WIDGET = { id: 'gw1', name: 'Gewährleistung endet bald', sourceKey: 'gewaehrleistung-due', sourceLabel: 'Gewährleistung endet', href: '/vehicles/gewaehrleistung-due?days=30', displayType: 'list', createdAt: '2026-12-05T20:57:26.528Z' }

const dueRow = (index: number, plate: string | null) => {
  const row = mockGewaehrleistungDueRow(index)
  return { ...row, gewaehrleistung_ends_on: '2026-12-19T00:00:00.000Z', vehicle: { ...row.vehicle, make: 'Skoda', model: 'Octavia', plate } }
}

async function openDashboard(page: Page, answer: { status: number; rows: unknown[] }, expected?: ExpectedApiError) {
  await mockSetupDone(page)
  const errors = trackErrors(page, expected)
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await mockScopeContextHandshake(page)
  // The other dashboard tiles and the shell call these endpoints; answer them so the flow has no unrelated network errors.
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  for (const path of ['/api/customers', '/api/vehicles', '/api/inventory', '/api/vehicles/pickerl-due', '/api/workshop/orders', '/api/sales-orders', '/api/purchase-invoices']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill(json({ count: 0, isCapped: false, scopeContextDigest: e2eActiveScopeContextDigest(page) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) => route.fulfill(json({ data: [WIDGET] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/gewaehrleistung-due'), (route) =>
    route.fulfill(json({ data: answer.rows, meta: { total: answer.rows.length, page: 1, pageSize: 25, pageCount: 1, scopeContextDigest: e2eActiveScopeContextDigest(page) } }, answer.status)),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)))
  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: WIDGET.name })).toBeVisible()
  return errors
}

const card = (page: Page) => page.getByRole('heading', { name: WIDGET.name }).locator('xpath=ancestor::div[contains(@class,"h-full")][1]')

test.describe('AUT-2859: warranty-due list widget', () => {
  for (const width of [1280, 375]) {
    test(`rows show vehicle, customer and German day, with and without plate (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = await openDashboard(page, { status: 200, rows: [dueRow(0, 'DEMO-GW-TODAY'), dueRow(1, null)] })
      await expect(card(page).getByRole('listitem')).toHaveText(['DEMO-GW-TODAY · Skoda Octavia · Gewaehr0 · 19.12.2026', 'Skoda Octavia · Gewaehr1 · 19.12.2026'])
      await expect(card(page)).not.toContainText('T00:00')
      expect(errors).toEqual([])
      await card(page).scrollIntoViewIfNeeded()
      await testInfo.attach(`dashboard-gewaehrleistung-widget-rows-de-${width}`, { body: await card(page).screenshot(), contentType: 'image/png' })
    })
  }

  test('no due vehicles shows the empty state', async ({ page }, testInfo) => {
    const errors = await openDashboard(page, { status: 200, rows: [] })
    await expect(card(page).getByText('Keine Daten für dieses Widget.')).toBeVisible()
    await expect(card(page).getByRole('listitem')).toHaveCount(0)
    await expect(card(page).getByRole('link', { name: 'Alle anzeigen' })).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-gewaehrleistung-widget-empty-de-1280', { body: await card(page).screenshot(), contentType: 'image/png' })
  })

  test('a load error shows the message with retry', async ({ page }, testInfo) => {
    const errors = await openDashboard(page, { status: 500, rows: [] }, { status: 500, urlSuffix: 'followUpStand=ACTIVE' })
    await expect(card(page).getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('dashboard-gewaehrleistung-widget-error-de-1280', { body: await card(page).screenshot(), contentType: 'image/png' })
  })
})
