import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'
import { deErrorCode } from './helpers/de-errors'
import { DE_COMMON_ACTIONS, DE_INVENTORY } from './helpers/de-inventory'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { expectNoPageScroll } from './utils/phone-layout'

const mockTyreSet = {
  id: 'tyre-set-1',
  customerId: 'cust-1',
  vehicleId: 'veh-1',
  siteId: 'site-1',
  locationId: 'loc-1',
  locationCode: 'RACK-A',
  label: 'Winter 18"',
  season: 'WINTER',
  tyreCount: 4,
  rimType: 'ALLOY',
  brand: null,
  model: null,
  dimension: '225/45 R18',
  dotCodes: [],
  treadDepthMm: null,
  conditionNotes: null,
  status: 'IN_STORAGE',
  storedSince: '2026-01-01',
  plannedSwapOn: '2026-03-01',
  binLabel: 'R3-F2-07',
  customerName: 'Demo Kunde',
  vehiclePlate: 'W-TEST-1',
  customerPhone: '+43123456789',
  customerEmail: 'pilot@example.com',
  events: [],
}

test.describe('Reifenlager', () => {
  test('shows tyre storage list', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([mockTyreSet])),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      })
    })

    await corePage.navigate('/workshop/tyre-storage')
    await expect(page.getByText('Winter 18"')).toBeVisible()
  })

  test('due view shows phone and email columns', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [mockTyreSet] }),
      })
    })

    await corePage.navigate('/workshop/tyre-storage')
    await page.getByRole('button', { name: new RegExp(DE_INVENTORY.actions.dueForSwap) }).click()
    await expect(page.getByText('+43123456789')).toBeVisible()
    await expect(page.getByText('pilot@example.com')).toBeVisible()
  })

  test('check-in dialog requires location and surfaces 409', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...mockTyreSet, status: 'RETURNED', locationId: null }),
        })
        return
      }
      await route.continue()
    })
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/inventory/locations'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            { id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' },
            { id: 'loc-2', code: 'RACK-B', name: 'Rack B', type: 'customer_storage' },
          ]),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1/check-in'),
      async (route) => {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Tyre set status changed concurrently. Please refresh.' }),
        })
      },
    )

    await corePage.navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByRole('heading', { name: 'Winter 18"' })).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
    await page.getByRole('combobox').click()
    await page.getByRole('option', { name: 'RACK-A' }).click()
    await page.getByRole('button', { name: DE_COMMON_ACTIONS.confirm }).click()
    await expect(page.getByText(deErrorCode('HTTP_409'))).toBeVisible()
  })

  // AUT-1119 scenario 4: on a phone the tyre chips are one-tap targets that wrap instead of widening the page.
  test('WHEN the vehicle page shows tyre chips at 375px THEN each chip is at least 44px high, wraps and does not overflow', async ({ page }, testInfo) => {
    const phoneTyreSets = [
      { ...mockTyreSet, id: 'tyre-set-1', locationCode: 'QA1130R-R01', binLabel: 'QA1130R-R01-A3', plannedSwapOn: '2026-12-01' },
      { ...mockTyreSet, id: 'tyre-set-2', label: 'Sommer 17"', season: 'SUMMER', status: 'ON_VEHICLE', plannedSwapOn: null },
    ]
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'veh-1',
          vin: 'WAUZZZ8V1GA000001',
          make: 'Audi',
          model: 'A3',
          year: 2018,
          license_plate: 'W-12345X',
          status: 'ACTIVE',
          customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' },
          pickerl_due: { due_date: '2027-03-31', due_month: '2027-03', status: 'OK', warnings: [] },
          sales: [],
          sales_orders: [],
          workshop_orders: [],
          invoices: [],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/parties'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], suggested_bill_to: null }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/inspection-records'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/pickerl-open-order'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(null) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: phoneTyreSets }) }),
    )

    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, 'Reifenlager').navigate('/vehicles/veh-1')

    const storedChip = page.getByRole('link', { name: /Winter 18"/ })
    const onVehicleChip = page.getByRole('link', { name: /Sommer 17"/ })
    await expect(storedChip).toBeVisible()
    await expect(onVehicleChip).toBeVisible()
    await expect(storedChip).toContainText('QA1130R-R01 · QA1130R-R01-A3')
    await expect(storedChip).toContainText('01.12.2026')

    for (const chip of [storedChip, onVehicleChip]) {
      const box = await chip.boundingBox()
      expect(box!.height, 'chip touch target at 375px').toBeGreaterThanOrEqual(43.5)
      expect(box!.width, 'chip stays inside the screen').toBeLessThanOrEqual(375)
    }
    // The chips wrap: they do not sit side by side beyond the screen.
    const storedBox = (await storedChip.boundingBox())!
    const onVehicleBox = (await onVehicleChip.boundingBox())!
    const sameRow = Math.abs(storedBox.y - onVehicleBox.y) < 8
    expect(sameRow ? storedBox.width + onVehicleBox.width <= 375 : true, 'chips wrap or fit at 375px').toBe(true)
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1119-vehicle-tyre-chips-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
