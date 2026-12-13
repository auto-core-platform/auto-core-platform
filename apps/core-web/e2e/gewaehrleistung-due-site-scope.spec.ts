import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1781: the list names its site, can show every site the user may use and then adds a site column. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'
const ACTIVE_SITE_ID = 'e2e-site-id'
const DAY_MS = 86_400_000

const SITES = [
  { id: ACTIVE_SITE_ID, code: 'WIE', name: 'Wien', legalEntityId: 'le-1' },
  { id: 'site-graz', code: 'GRZ', name: 'Graz', legalEntityId: 'le-1' },
]

function viennaDay(offsetDays: number) {
  const today = formatLocalDateInZone(new Date(), 'Europe/Vienna')
  return new Date(Date.parse(`${today}T00:00:00Z`) + offsetDays * DAY_MS).toISOString()
}

const saleRow = (index: number, plate: string, site: { id: string; name: string }) => ({
  id: `gwl-site-${index}`,
  sale_number: `V-${3000 + index}`,
  site,
  vehicle_id: `veh-site-${index}`,
  customer_id: `cust-site-${index}`,
  vehicle: { id: `veh-site-${index}`, make: 'Seat', model: 'Leon', year: 2022, plate, vin: null },
  customer: { id: `cust-site-${index}`, first_name: 'Anna', last_name: `Alpin ${index}`, company_name: null },
  handed_over_at: '2024-12-05T00:00:00.000Z',
  gewaehrleistung_ends_on: viennaDay(10 + index),
  presumption_ends_on: null,
  gewaehrleistung_rule_version: null,
})

const wien = saleRow(1, 'W-GW01', { id: ACTIVE_SITE_ID, name: 'Wien' })
const graz = saleRow(2, 'G-GW20', { id: 'site-graz', name: 'Graz' })

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function mockApis(page: Page, sites = SITES) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: sites }))
  return mockCursorList(page, {
    path: API,
    rows: [wien, graz],
    filterRows: (all, params) => {
      const siteId = params.get('siteId')
      if (siteId === 'ALL') return all
      return all.filter((row) => (row as typeof wien).site.id === (siteId ?? ACTIVE_SITE_ID))
    },
  })
}

test.describe('Gewährleistung fällig: Standort (AUT-1781)', () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`header names the active site and the list asks for it only at ${viewport.width}px`, async ({ page }, testInfo) => {
      const requests = await mockApis(page)
      await page.setViewportSize(viewport)
      await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

      await expect(page.getByText('Standort: Wien')).toBeVisible()
      await expect(rowLocator(page, viewport.width)).toHaveCount(1)
      await expect(rowLocator(page, viewport.width).filter({ hasText: 'W-GW01' })).toHaveCount(1)
      expect(requests.list.every((url) => !url.searchParams.has('siteId'))).toBe(true)
      await expectNoPageScroll(page)
      await testInfo.attach(`gewaehrleistung-due-site-active-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`all sites lists the Graz sale with a site column at ${viewport.width}px`, async ({ page }, testInfo) => {
      const requests = await mockApis(page)
      await page.setViewportSize(viewport)
      await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
      await expect(rowLocator(page, viewport.width)).toHaveCount(1)

      await page.getByLabel(deVehicles.gewaehrleistungDue.siteAria).selectOption('ALL')

      await expect(page.getByText('Standort: Alle Standorte')).toBeVisible()
      await expect(rowLocator(page, viewport.width)).toHaveCount(2)
      const grazRow = rowLocator(page, viewport.width).filter({ hasText: 'G-GW20' })
      await expect(grazRow.getByText('Graz', { exact: true })).toBeVisible()
      if (viewport.width >= 768) {
        await expect(page.getByRole('columnheader', { name: deVehicles.gewaehrleistungDue.columns.site })).toBeVisible()
      }
      expect(requests.list.some((url) => url.searchParams.get('siteId') === 'ALL')).toBe(true)
      await expectNoPageScroll(page)
      await testInfo.attach(`gewaehrleistung-due-site-all-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('a user with one site gets no site filter at 375px', async ({ page }, testInfo) => {
    await mockApis(page, [SITES[0]])
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

    await expect(page.getByText('Standort: Wien')).toBeVisible()
    await expect(page.getByLabel(deVehicles.gewaehrleistungDue.siteAria)).toHaveCount(0)
    await expectNoPageScroll(page)
    await testInfo.attach('gewaehrleistung-due-site-single-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
