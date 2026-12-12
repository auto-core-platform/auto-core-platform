import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockCursorList } from './utils/cursor-list-mock'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1773: the due window (30/60/90) lives in `?days=` and survives Back, reload and bad values. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'

const saleRow = (index: number) => ({
  id: `gwl-win-${index}`,
  sale_number: `V-${3000 + index}`,
  vehicle_id: `veh-win-${index}`,
  customer_id: `cust-win-${index}`,
  vehicle: { id: `veh-win-${index}`, make: 'Opel', model: 'Corsa', year: 2021, plate: `W-GW4${index}`, vin: null },
  customer: { id: `cust-win-${index}`, first_name: 'Susi', last_name: `Sorglos ${index}`, company_name: null },
  handed_over_at: '2025-12-05T00:00:00.000Z',
  gewaehrleistung_ends_on: '2027-01-20T00:00:00.000Z',
  presumption_ends_on: null,
  gewaehrleistung_rule_version: null,
})

async function mockDueApi(page: Page, rows: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  return mockCursorList(page, {
    path: API,
    rows: rows as never[],
    filterRows: (all, params) => (params.get('endsWithinDays') === '90' ? all : all.slice(0, 1)),
  })
}

const select = (page: Page) => page.getByLabel(deVehicles.gewaehrleistungDue.windowAria)
const tableRows = (page: Page) => page.locator('tr[data-table-row="true"], li[data-table-row="true"]')

test.describe('Gewährleistung fällig: Zeitraum in der URL (AUT-1773)', () => {
  test('keeps 90 days after opening a vehicle and going back', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockDueApi(page, [saleRow(1), saleRow(2)])
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
    await expect(tableRows(page)).toHaveCount(1)

    await select(page).selectOption('90')
    await expect(page).toHaveURL(/days=90/)
    await expect(tableRows(page)).toHaveCount(2)

    await tableRows(page).first().click()
    await expect(page).toHaveURL(/\/vehicles\/veh-win-/)
    await page.goBack()

    await expect(select(page)).toHaveValue('90')
    await expect(tableRows(page)).toHaveCount(2)
    await testInfo.attach('gewaehrleistung-due-days-90-after-back-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.reload()
    await expect(select(page)).toHaveValue('90')
    expect(errors.filter((error) => !error.includes('/api/vehicles'))).toEqual([])
  })

  test('falls back to 30 days for an invalid value at 375px', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    const requests = await mockDueApi(page, [saleRow(1), saleRow(2)])
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(`${PATH}?days=45`)

    await expect(select(page)).toHaveValue('30')
    await expect(tableRows(page)).toHaveCount(1)
    expect(requests.list.every((url) => url.searchParams.get('endsWithinDays') !== '45')).toBe(true)
    await testInfo.attach('gewaehrleistung-due-days-invalid-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('opens a shared 90-day link directly', async ({ page }) => {
    await mockDueApi(page, [saleRow(1), saleRow(2)])
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(`${PATH}?days=90`)
    await expect(select(page)).toHaveValue('90')
    await expect(tableRows(page)).toHaveCount(2)
  })
})
