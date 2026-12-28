import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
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
  // The box is offered only with a data provider (AUT-4745).
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/identity-lookup'), (route) =>
    route.fulfill(json({ available: true, suggestion: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(json(createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0097', status: 'OPEN', customer, vehicle }))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(json(customer)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}`), (route) =>
    route.fulfill(json({ ...vehicle, sales_orders: [], workshop_orders: [], invoices: [], customer, make_brand_id: null, identity_input_fingerprint: null, identity_resolved_at: null, identity_keys: null, vin: null, ...getIdentity() })),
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

    test('WHEN a vehicle with VIN and a current resolution is opened THEN no hint text shows', async ({ page }, testInfo) => {
      const banner = await open(page, RESOLVED)
      await expect(banner.getByText('Veraltet')).toHaveCount(0)
      await expect(page.getByTestId('vehicle-identity-vin-missing')).toHaveCount(0)
      await expect(banner.getByText('Aufgelöst', { exact: true })).toHaveCount(0)
      await expect(banner.getByText('Veraltet')).toHaveCount(0)
      await testInfo.attach(`vehicle-identity-current-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a VIN is added afterwards THEN "FIN fehlt" disappears and the resolution runs', async ({ page }, testInfo) => {
      const vehicleState = { current: {} as IdentityOverrides }
      const calls = { patches: 0, resolves: 0 }
      await mockOrder(page, () => vehicleState.current)
      const customer = createMockCustomer({ first_name: 'Jane', last_name: 'Smith' })
      const detailPaths: Array<[string, unknown]> = [
        [`/api/vehicles/${VEHICLE_ID}/parties`, { data: [], suggested_bill_to: null }],
        [`/api/vehicles/${VEHICLE_ID}/inspection-records`, []],
        [`/api/vehicles/${VEHICLE_ID}/pickerl-open-order`, null],
        [`/api/vehicles/${VEHICLE_ID}/notices`, { data: [] }],
        [`/api/tyre-sets/by-vehicle/${VEHICLE_ID}`, []],
        [`/api/tyre-sets/by-customer/${customer.id}`, []],
        ['/api/inspection-source-connections', { data: [] }],
        ['/api/me/sites', []],
        ['/api/saved-views', []],
      ]
      for (const [path, body] of detailPaths) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.request().method() === 'GET' ? route.fulfill(json(body)) : route.fallback(),
        )
      }
      await ensureDefaultScopeContextHandshake(page)
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}`), (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback()
        calls.patches += 1
        vehicleState.current = { vin: 'WVWZZZ1KZ6W000001' }
        return route.fulfill(json({ id: VEHICLE_ID, vin: 'WVWZZZ1KZ6W000001' }))
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/resolve-identity`), (route) => {
        calls.resolves += 1
        vehicleState.current = RESOLVED
        const differences = [
          { field: 'model', current: 'Octavia', suggested: 'Octavia Combi' },
          { field: 'year', current: 2004, suggested: 2005 },
        ]
        return route.fulfill(json({ id: VEHICLE_ID, make: 'Skoda', model: 'Octavia', year: 2004, ...RESOLVED, differences }))
      })

      const corePage = new AutoCorePage(page, 'Order')
      await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
      await expect(page.getByTestId('vehicle-identity-vin-missing')).toBeVisible()

      // The VIN is entered on the vehicle (inline edit); then back to the order.
      await page.goto(`/vehicles/${VEHICLE_ID}`)
      await page.getByRole('button', { name: 'FIN hinzufügen' }).click()
      const input = page.getByRole('textbox', { name: 'Fahrzeug-FIN' })
      await input.fill('WVWZZZ1KZ6W000001')
      await input.press('Enter')
      await expect.poll(() => calls.patches).toBe(1)
      await page.goBack()

      const banner = page.getByTestId('vehicle-identity-banner')
      await expect(banner).toBeVisible()
      await expect(page.getByTestId('vehicle-identity-vin-missing')).toHaveCount(0)
      const resolveButton = page.getByTestId('resolve-vehicle-identity-button')
      await expect(resolveButton).toContainText('Fahrzeugdaten neu ermitteln')
      await resolveButton.click()
      await expect.poll(() => calls.resolves).toBe(1)

      // AUT-4745: what differs is only shown; keeping it sends nothing more.
      const comparison = page.getByTestId('vehicle-data-differences')
      await expect(comparison).toContainText('Bisher: Octavia')
      await expect(comparison).toContainText('Neu: Octavia Combi')
      await expect(comparison.getByRole('button', { name: 'Übernehmen' })).toBeDisabled()
      await testInfo.attach(`vehicle-data-differences-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await comparison.getByRole('button', { name: 'Alles behalten' }).click()
      await expect(comparison).toHaveCount(0)
      expect(calls.patches).toBe(1)

      await expect(banner.getByText('Veraltet')).toHaveCount(0)
      await expect(banner.getByText(/Schlüssel:/)).toBeVisible()
      await expect(page.getByTestId('vehicle-identity-vin-missing')).toHaveCount(0)
      await banner.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-identity-vin-added-resolved-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
