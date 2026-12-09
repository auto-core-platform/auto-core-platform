import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1772: the warranty-due list shows make/model under the plate and finds the vehicle by every handle a caller uses. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'

const row = (id: string, vehicle: Record<string, unknown>, customer: Record<string, unknown>, saleNumber: string) => ({
  id,
  sale_number: saleNumber,
  vehicle_id: `veh-${id}`,
  customer_id: `cust-${id}`,
  vehicle: { id: `veh-${id}`, year: 2019, ...vehicle },
  customer: { id: `cust-${id}`, company_name: null, ...customer },
  handed_over_at: '2026-01-10T00:00:00.000Z',
  gewaehrleistung_ends_on: '2027-01-10T00:00:00.000Z',
  presumption_ends_on: '2026-07-10T00:00:00.000Z',
  gewaehrleistung_rule_version: null,
})

const ROWS = [
  row(
    'golf',
    { make: 'Volkswagen', model: 'Golf Variant', plate: 'DEMO-GW-2Y', vin: 'WARRANTYDEMO00001' },
    { first_name: 'Max', last_name: 'Mustermann', phone: '+43 650 5550002' },
    'VS-2026-0001',
  ),
  row(
    'peugeot',
    { make: 'Peugeot', model: '3008 GT Line', plate: null, vin: null },
    { first_name: 'Anna', last_name: 'Beispiel', phone: null },
    'VS-2026-0002',
  ),
]

async function mockList(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher(API), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: ROWS, meta: { total: ROWS.length, page: 1, pageSize: ROWS.length, pageCount: 1 } }),
    })
  })
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Gewährleistung fällig search (AUT-1772)', () => {
  test('shows make and model under the plate and finds the vehicle by every handle', async ({ page }, testInfo) => {
    await mockList(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

    await expect(page.getByText('DEMO-GW-2Y')).toBeVisible()
    await expect(page.getByText('Volkswagen Golf Variant · 2019')).toBeVisible()
    await expect(page.getByText('Peugeot 3008 GT Line · 2019')).toBeVisible()
    await attach(testInfo, 'gewaehrleistung-due-vehicle-cell-de-1280', page)

    const search = page.getByPlaceholder(deVehicles.gewaehrleistungDue.searchPlaceholder).first()
    for (const term of ['Golf', 'demogw2y', 'DEMO GW 2Y', 'WARRANTYDEMO00001', 'VS-2026-0001', '06505550002', 'Mustermann Max']) {
      await search.fill(term)
      await expect(page.getByText('Volkswagen Golf Variant · 2019'), term).toBeVisible()
      await expect(page.getByText('Peugeot 3008 GT Line · 2019'), term).toHaveCount(0)
    }
    await attach(testInfo, 'gewaehrleistung-due-search-phone-de-1280', page)
  })

  test('shows an empty state for a search without a match at 375px', async ({ page }, testInfo) => {
    await mockList(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(`${PATH}?search=Passat`)

    await expect(page.getByText(deVehicles.gewaehrleistungDue.empty)).toBeVisible()
    await attach(testInfo, 'gewaehrleistung-due-search-empty-de-375', page)
  })
})
