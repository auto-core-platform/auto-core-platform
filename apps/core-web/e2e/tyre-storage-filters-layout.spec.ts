import { test, expect, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { collectFlowErrors } from './helpers/flow-errors'
import { waitForDeNamespace } from './helpers/wait-for-i18n'

/** AUT-2107: compact filter area; the list starts high on tablet and shows every column on desktop. */

const baseSet = {
  customerId: 'cust-1',
  vehicleId: 'veh-1',
  siteId: 'site-1',
  tyreCount: 4,
  rimType: 'ALLOY',
  dotCodes: [],
  events: [],
  customerName: 'Demo Kunde',
  season: 'WINTER',
  status: 'IN_STORAGE',
  locationId: 'loc-1',
  locationCode: 'RACK-A',
  plannedSwapOn: '2027-03-01',
  binLabel: 'R3-F2-07',
}
const rows = [1, 2, 3, 4, 5].map((n) => ({ ...baseSet, id: `set-${n}`, number: `TS-00010${n}`, label: `Winter ${n}`, vehiclePlate: `W-${n}` }))

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function mockPage(page: Page) {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) =>
    json(route, { recommendationOverrides: {}, tyreQrScanEnabled: false, dueForSwapDays: 14 }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    json(route, [{ id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' }]),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) => json(route, { data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    json(route, [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }]),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) => json(route, { data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => json(route, []))
  await mockCursorList(page, { path: '/api/tyre-sets', rows })
}

test.describe('AUT-2107 tyre storage filter layout', () => {
  test('WHEN the list opens at 1440x900 THEN all columns fit without horizontal scroll and the due range is one row', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockPage(page)
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByText('Winter 1')).toBeVisible()
    const from = page.getByLabel('Fällig ab').first()
    const to = page.getByLabel('Fällig bis').first()
    expect((await from.boundingBox())!.y).toBeLessThan((await to.boundingBox())!.y + 2)
    expect((await from.boundingBox())!.width).toBeLessThan(400)
    const header = page.getByRole('columnheader', { name: /Wechsel fällig/ })
    await expect(header).toBeVisible()
    const box = (await header.boundingBox())!
    expect(box.x + box.width, 'last column inside the viewport').toBeLessThanOrEqual(1440)
    const scroller = page.locator('table').first().locator('xpath=ancestor::div[contains(@class,"overflow-x")][1]')
    if ((await scroller.count()) > 0) {
      expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth), 'no horizontal table scroll').toBeLessThanOrEqual(0)
    }
    await testInfo.attach('aut-2107-list-columns-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors).toEqual([])
  })

  test('WHEN the list opens at 768x1024 THEN it starts in the upper half and active filters stay visible', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 768, height: 1024 })
    await mockPage(page)
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage?season=WINTER')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByText('Winter 1')).toBeVisible()
    const toggle = page.getByTestId('tyre-filters-toggle')
    await expect(toggle).toBeVisible()
    await expect(toggle).toContainText('1')
    const firstRow = (await page.getByText('Winter 1').boundingBox())!
    expect(firstRow.y, 'list starts in the upper half').toBeLessThan(512)
    await testInfo.attach('aut-2107-list-collapsed-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    await toggle.click()
    await expect(page.getByLabel('Fällig ab').first()).toBeVisible()
    await expect(page).toHaveURL(/season=WINTER/)
    await testInfo.attach('aut-2107-filters-open-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors).toEqual([])
  })

  test('WHEN the list opens at 768x1024 THEN plate, customer and bin show without sideways scroll and the column menu still works', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 768, height: 1024 })
    await mockPage(page)
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    const row = page.locator('[data-table-row="true"]').first()
    await expect(row).toBeVisible()
    for (const column of ['vehiclePlate', 'customerName', 'binLabel']) {
      const cell = row.locator(`[data-column-id="${column}"]`)
      await expect(cell).toBeInViewport({ ratio: 1 })
      expect(await cell.evaluate((node) => node.scrollWidth - node.clientWidth), column).toBeLessThanOrEqual(1)
    }
    await expect(row.locator('[data-column-id="season"]')).toHaveCount(0)
    await testInfo.attach('aut-4174-tyre-list-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByTestId('data-table-toolbar-actions').getByRole('button', { name: 'Spalten' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Saison' }).click()
    await expect(row.locator('[data-column-id="season"]')).toHaveCount(1)
    expect(flowErrors).toEqual([])
  })
})
