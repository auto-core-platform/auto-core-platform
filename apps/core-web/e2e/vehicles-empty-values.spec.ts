import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_CUSTOMERS } from './helpers/de-customers'
import { createMockCustomerDetailResponse, createMockVehicleListItem } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'

test.beforeEach(async ({ page }) => { await mockNoLegacyDocuments(page) })

const VEHICLE_VIN = createMockVehicleListItem({ id: 'veh-vin', make: 'VW', model: 'Golf', vin: 'WVWZZZ1KZAW000002', plate: null, customer: null })

/** AUT-1763: an empty VIN, plate and customer show the same muted dash in the vehicle list, the peek and the customer tab. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const VEHICLE = createMockVehicleListItem({ id: 'veh-empty', make: 'Fiat', model: 'Panda', vin: null, plate: null, customer: null })
const CUSTOMER_ID = 'cust-empty-values'

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(json(body))
  })
}

/** Console errors, page errors, failed requests and 4xx/5xx answers of the flow. */
function collectProblems(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockVehicleList(page: Page, vehicle = VEHICLE) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/vehicles/capped-count', { count: 1, isCapped: false })
  await mockJson(page, '/api/vehicles/veh-empty', VEHICLE)
  await mockJson(page, '/api/vehicles/veh-empty/notices', { data: [], open_count: 0 })
  await mockJson(page, '/api/vehicles', { data: [vehicle], meta: { total: 1, page: 1, limit: 10, pageCount: 1 } })
  await ensureDefaultScopeContextHandshake(page)
}

for (const width of [375, 1280]) {
  test.describe(`Empty values at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN VIN, plate and customer are empty THEN the list row shows "ohne Kennzeichen", no dash pair and no "k. A."', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockVehicleList(page)
      await new AutoCorePage(page, '').navigate('/vehicles')

      const row = page.locator('[data-table-row="true"]').first()
      await expect(row).toContainText('Fiat Panda')
      await expect(row).toContainText('ohne Kennzeichen')
      await expect(row).not.toContainText('…')
      // Anti-criterion: never "— —" as vehicle title; phone cards leave empty cells out.
      if (width === 375) await expect(row).not.toContainText('—')
      else await expect(row.getByText('—')).toHaveCount(2)
      await expect(row).not.toContainText('k. A.')
      await expect(page.getByText('Anzahl nicht verfügbar')).toHaveCount(0)

      await testInfo.attach(`vehicles-empty-values-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console and network errors').toEqual([])
    })

    test('WHEN a vehicle has a VIN but no plate THEN the list shows "ohne Kennzeichen" and the last 6 VIN characters', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockVehicleList(page, VEHICLE_VIN)
      await new AutoCorePage(page, '').navigate('/vehicles')

      const row = page.locator('[data-table-row="true"]').first()
      await expect(row).toContainText('VW Golf')
      await expect(row).toContainText('ohne Kennzeichen · …000002')
      await expect(row).not.toContainText('— —')

      await testInfo.attach(`vehicles-no-plate-vin-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console and network errors').toEqual([])
    })

    test('WHEN the peek of that vehicle opens THEN plate, VIN and customer show the same dash', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockVehicleList(page)
      await new AutoCorePage(page, '').navigate('/vehicles?peek=veh-empty')

      const sheet = page.getByTestId('entity-peek-sheet')
      await expect(sheet).toContainText('Panda')
      await expect(sheet.getByText('—')).toHaveCount(3)
      await expect(sheet).not.toContainText('k. A.')
      await expect(sheet).not.toContainText('Nicht zugewiesen')

      await testInfo.attach(`vehicles-empty-values-peek-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console and network errors').toEqual([])
    })

    test('WHEN the customer has a vehicle without VIN, plate and validity THEN the Fahrzeuge tab shows dashes', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      const detail = createMockCustomerDetailResponse({
        id: CUSTOMER_ID,
        first_name: 'Petra',
        last_name: 'Pendler',
        vehicles: [{ id: 'veh-empty', make: 'Fiat', model: 'Panda', year: 2020, vin: null, plate: null }],
      } as never)
      await mockJson(page, '/api/me/sites', [])
      await mockJson(page, '/api/saved-views', [])
      await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, [])
      await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })
      await mockJson(page, `/api/customers/${CUSTOMER_ID}`, detail)
      await mockJson(page, `/api/customers/${CUSTOMER_ID}/notes`, { data: [] })
      await mockJson(page, `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, {})
      await mockJson(page, '/api/finance/receivables/summary', {})
      await ensureDefaultScopeContextHandshake(page)
      await page.goto(`/customers/${CUSTOMER_ID}`)

      await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.vehicles, exact: true }).click()
      const panel = page.getByRole('tabpanel')
      await expect(panel).toContainText('Fiat Panda')
      await expect(panel.getByText('—').first()).toBeVisible()
      await expect(panel).not.toContainText('k. A.')

      await testInfo.attach(`customer-vehicles-empty-values-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console and network errors').toEqual([])
    })
  })
}
