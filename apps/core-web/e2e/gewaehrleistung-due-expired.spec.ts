import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1770: Basisfristen that expired in the last 30 days stay visible in their own view, marked with the days since. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'
const DAY_MS = 86_400_000

/** Calendar day (`YYYY-MM-DD`) `offsetDays` from today on the Vienna day the page itself counts from. */
function viennaDay(offsetDays: number) {
  const today = formatLocalDateInZone(new Date(), 'Europe/Vienna')
  return new Date(Date.parse(`${today}T00:00:00Z`) + offsetDays * DAY_MS).toISOString()
}

const saleRow = (index: number, endsOffsetDays: number) => ({
  id: `gwl-exp-${index}`,
  sale_number: `V-${2000 + index}`,
  vehicle_id: `veh-exp-${index}`,
  customer_id: `cust-exp-${index}`,
  vehicle: { id: `veh-exp-${index}`, make: 'Opel', model: 'Corsa', year: 2021, plate: `W-GW0${index}`, vin: null },
  customer: { id: `cust-exp-${index}`, first_name: 'Susi', last_name: `Sorglos ${index}`, company_name: null },
  handed_over_at: '2024-12-05T00:00:00.000Z',
  gewaehrleistung_ends_on: viennaDay(endsOffsetDays),
  presumption_ends_on: null,
  gewaehrleistung_rule_version: null,
})

const upcoming = [saleRow(1, 10)]
const expired = [saleRow(2, -1), saleRow(3, -30)]

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function mockDueApi(page: Page, rows: { upcoming: unknown[]; expired: unknown[] }) {
  return mockCursorList(page, {
    path: API,
    rows: [...rows.upcoming, ...rows.expired],
    filterRows: (all, params) => (params.has('expiredWithinDays') ? rows.expired : rows.upcoming) as typeof all,
  })
}

test.describe('Gewährleistung fällig: abgelaufene Fristen (AUT-1770)', () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`expired window lists missed cases with one days-since badge at ${viewport.width}px`, async ({ page }, testInfo) => {
      const requests = await mockDueApi(page, { upcoming, expired })
      await page.setViewportSize(viewport)
      await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
      await expect(rowLocator(page, viewport.width)).toHaveCount(1)

      await page.getByLabel(deVehicles.gewaehrleistungDue.windowAria).selectOption('expired')

      await expect(rowLocator(page, viewport.width)).toHaveCount(2)
      // One days-since marker per expired row (the Restlaufzeit badge), never a second copy.
      const rows = rowLocator(page, viewport.width)
      await expect(rows.filter({ hasText: 'W-GW02' }).getByText(/seit \d+ Tag/)).toHaveCount(1)
      await expect(rows.filter({ hasText: 'W-GW02' }).getByText('seit 1 Tag', { exact: true })).toBeVisible()
      await expect(rows.filter({ hasText: 'W-GW03' }).getByText(/seit \d+ Tag/)).toHaveCount(1)
      await expect(rows.filter({ hasText: 'W-GW03' }).getByText('seit 30 Tagen', { exact: true })).toBeVisible()
      await expect(page.getByText(/abgelaufen seit/)).toHaveCount(0)
      expect(requests.list.some((url) => url.searchParams.get('expiredWithinDays') === '30' && !url.searchParams.has('endsWithinDays'))).toBe(true)
      // The title stays on one line: a squeezed card would wrap the plate character by character.
      const title = rowLocator(page, viewport.width).first().getByText('W-GW02', { exact: false }).first()
      const titleBox = await title.boundingBox()
      expect(titleBox?.width).toBeGreaterThan(80)
      expect(titleBox?.height).toBeLessThan(30)
      await expectNoPageScroll(page)
      await testInfo.attach(`gewaehrleistung-due-expired-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('upcoming windows show no expired marker', async ({ page }) => {
    await mockDueApi(page, { upcoming, expired })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
    await expect(rowLocator(page, 1280)).toHaveCount(1)
    await expect(page.getByText(/abgelaufen seit/)).toHaveCount(0)
  })

  test('shows the empty state when nothing expired at 375px', async ({ page }, testInfo) => {
    await mockDueApi(page, { upcoming, expired: [] })
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
    await page.getByLabel(deVehicles.gewaehrleistungDue.windowAria).selectOption('expired')

    await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer')
    await expect(page.getByText(deVehicles.gewaehrleistungDue.emptyExpired)).toBeVisible()
    await expect(rowLocator(page, 375)).toHaveCount(0)
    await expectNoPageScroll(page)
    await testInfo.attach('gewaehrleistung-due-expired-empty-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
