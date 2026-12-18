import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'

/**
 * AUT-2627: a vehicle without VIN shows only the calm "FIN fehlt" line in the identity box: no "Veraltet" badge, no keys
 * line, no "Fahrzeugdaten neu ermitteln". "Veraltet" only applies to a vehicle with VIN and an old resolution. The API
 * is mocked.
 */

const ORDER_ID = 'order-identity'
const VEHICLE_ID = 'veh-identity'
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

type IdentityOverrides = Record<string, unknown>

async function mockOrder(page: Page, getIdentity: () => IdentityOverrides) {
  const customer = createMockCustomer({ email: 'kundin@example.com', contact_email_ok: true })
  const vehicle = createMockVehicle({ id: VEHICLE_ID })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(json(createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0097', status: 'OPEN', customer, vehicle }))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(json(customer)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}`), (route) =>
    route.fulfill(json({ ...vehicle, make_brand_id: null, identity_input_fingerprint: null, identity_resolved_at: null, identity_keys: null, vin: null, ...getIdentity() })),
  )
}

const RESOLVED = {
  vin: 'WVWZZZ1KZ6W000001',
  make_brand_id: 42,
  identity_input_fingerprint: 'fp',
  identity_resolved_at: '2026-12-01T10:00:00.000Z',
  identity_keys: { vin: 'WVWZZZ1KZ6W000001' },
}

for (const viewport of VIEWPORTS) {
  test.describe(`AUT-2627 vehicle identity without VIN at ${viewport.width}px`, () => {
    test.use({ viewport })

    async function open(page: Page, identity: IdentityOverrides) {
      await mockOrder(page, () => identity)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
      const banner = page.getByTestId('vehicle-identity-banner')
      await expect(banner).toBeVisible()
      await banner.scrollIntoViewIfNeeded()
      return banner
    }

    test('WHEN a vehicle without VIN is opened THEN the box shows only "FIN fehlt" in warning colour', async ({ page }, testInfo) => {
      const banner = await open(page, {})
      const missing = page.getByTestId('vehicle-identity-vin-missing')
      await expect(missing).toHaveText('FIN fehlt')
      await expect(missing).toHaveClass(/text-warning/)
      await expect(missing).not.toHaveClass(/destructive/)
      await expect(banner.getByText('Veraltet')).toHaveCount(0)
      await expect(banner.getByText(/Schlüssel:/)).toHaveCount(0)
      await expect(banner.getByText('Aufgelöst')).toHaveCount(0)
      await expect(page.getByTestId('resolve-vehicle-identity-button')).toHaveCount(0)
      await testInfo.attach(`vehicle-identity-no-vin-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a vehicle with VIN and an old resolution is opened THEN "Veraltet" and the re-resolve button stay', async ({ page }, testInfo) => {
      const banner = await open(page, { ...RESOLVED, identity_resolved_at: null, identity_input_fingerprint: null })
      await expect(banner.getByText('Veraltet')).toBeVisible()
      await expect(page.getByTestId('resolve-vehicle-identity-button')).toBeEnabled()
      await expect(page.getByTestId('resolve-vehicle-identity-button')).toContainText('Fahrzeugdaten neu ermitteln')
      await expect(page.getByTestId('vehicle-identity-vin-missing')).toHaveCount(0)
      await testInfo.attach(`vehicle-identity-stale-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a vehicle with VIN and a current resolution is opened THEN no stale or missing hint shows', async ({ page }, testInfo) => {
      const banner = await open(page, RESOLVED)
      await expect(banner.getByText('Veraltet')).toHaveCount(0)
      await expect(page.getByTestId('vehicle-identity-vin-missing')).toHaveCount(0)
      await expect(banner.getByText('Aufgelöst', { exact: true })).toBeVisible()
      await testInfo.attach(`vehicle-identity-current-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a VIN is added afterwards THEN "FIN fehlt" disappears and the normal resolution state shows', async ({ page }, testInfo) => {
      let identity: IdentityOverrides = {}
      await mockOrder(page, () => identity)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
      await expect(page.getByTestId('vehicle-identity-vin-missing')).toBeVisible()

      identity = { ...RESOLVED, identity_resolved_at: null, identity_input_fingerprint: null }
      await page.reload()
      const banner = page.getByTestId('vehicle-identity-banner')
      await expect(banner.getByText('Veraltet')).toBeVisible()
      await expect(page.getByTestId('vehicle-identity-vin-missing')).toHaveCount(0)
      await expect(page.getByTestId('resolve-vehicle-identity-button')).toBeEnabled()
      await banner.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-identity-vin-added-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
