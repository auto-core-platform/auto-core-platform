import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1771: Restlaufzeit, expired Vermutungsfrist and the visible default sort of the warranty-due list. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'
// 00:30 on 7 Dec in Vienna, still 6 Dec in UTC: "heute" must follow the Vienna day.
const NOW = '2026-12-06T23:30:00Z'

test.use({ timezoneId: 'Europe/Vienna' })

const row = (index: number, endsOn: string, presumptionEndsOn: string) => ({
  id: `gwl-rem-${index}`,
  sale_number: `V-${2000 + index}`,
  vehicle_id: `veh-rem-${index}`,
  customer_id: `cust-rem-${index}`,
  vehicle: { id: `veh-rem-${index}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: `W-${2000 + index}`, vin: null },
  customer: { id: `cust-rem-${index}`, first_name: 'Maria', last_name: `Gruber ${index}`, company_name: null },
  handed_over_at: '2025-12-07T00:00:00.000Z',
  gewaehrleistung_ends_on: `${endsOn}T00:00:00.000Z`,
  presumption_ends_on: `${presumptionEndsOn}T00:00:00.000Z`,
  gewaehrleistung_rule_version: null,
})

const rows = () => [
  row(1, '2026-12-07', '2025-12-16'),
  row(2, '2026-12-08', '2025-12-16'),
  row(3, '2026-12-17', '2026-12-17'),
  row(4, '2027-01-21', '2027-06-01'),
]

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test.describe('Gewährleistung fällig Restlaufzeit (AUT-1771)', () => {
  for (const width of [1280, 375]) {
    test(`shows heute, morgen, in N Tagen and abgelaufen at ${width}px`, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(NOW)
      await mockCursorList(page, { path: API, rows: rows() })
      await page.setViewportSize({ width, height: 900 })
      await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

      const list = rowLocator(page, width)
      await expect(list.first()).toBeVisible()
      await expect(list.nth(0)).toContainText('heute')
      await expect(list.nth(1)).toContainText('morgen')
      await expect(list.nth(2)).toContainText('in 10 Tagen')
      await expect(list.nth(3)).toContainText('in 45 Tagen')
      await expect(page.getByText('abgelaufen', { exact: true })).toHaveCount(2)
      await expectNoPageScroll(page)
      await attach(testInfo, `gewaehrleistung-due-remaining-de-${width}`, page)
    })
  }

  test('the default sort is visible in the Basisfrist header', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(NOW)
    const requests = await mockCursorList(page, { path: API, rows: rows() })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

    await expect(rowLocator(page, 1280).first()).toBeVisible()
    await expect(page.getByRole('columnheader', { name: deVehicles.gewaehrleistungDue.columns.warrantyEnds })).toHaveAttribute(
      'aria-sort',
      'ascending',
    )
    const first = requests.list.find((url) => !url.searchParams.has('cursor'))
    expect(first?.searchParams.get('sortField')).toBe('gewaehrleistung_ends_on')
    expect(first?.searchParams.get('sortDirection')).toBe('asc')
    await attach(testInfo, 'gewaehrleistung-due-default-sort-de-1280', page)
  })
})
