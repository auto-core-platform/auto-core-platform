import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1784: voluntary dealer guarantee next to the legal warranty dates of the warranty-due list. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'

const row = (index: number, garantieMonths: number | null) => ({
  id: `gwl-gar-${index}`,
  sale_number: `V-${3000 + index}`,
  vehicle_id: `veh-gar-${index}`,
  customer_id: `cust-gar-${index}`,
  vehicle: { id: `veh-gar-${index}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: `W-${3000 + index}`, vin: null },
  customer: { id: `cust-gar-${index}`, first_name: 'Maria', last_name: `Gruber ${index}`, company_name: null },
  handed_over_at: '2025-12-20T00:00:00.000Z',
  gewaehrleistung_ends_on: '2026-12-20T00:00:00.000Z',
  presumption_ends_on: null,
  gewaehrleistung_rule_version: null,
  garantie_months: garantieMonths,
})

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test.describe('Gewährleistung fällig Händlergarantie (AUT-1784)', () => {
  for (const width of [1280, 375]) {
    test(`shows the guarantee end date or "Keine Garantie" at ${width}px`, async ({ page }, testInfo) => {
      await mockCursorList(page, { path: API, rows: [row(1, 12), row(2, null)] })
      await page.setViewportSize({ width, height: 900 })
      await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

      await expect(page.getByText('Garantie bis 20.12.2026').first()).toBeVisible()
      await expect(page.getByText('Keine Garantie').first()).toBeVisible()
      await attach(testInfo, `gewaehrleistung-due-garantie-de-${width}`, page)
    })
  }
})
