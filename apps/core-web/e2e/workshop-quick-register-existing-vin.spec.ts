import { test, expect } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson, openIntakeNewVehicleDialog, shopFormValues, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockEmptyPayerProposal } from './utils/start-service-mocks'

const oi = deWorkshop.orderIntake
/** The one expected 409 of the flow and the browser's console line for that same request. */
const EXPECTED_409 = [/^409: .*\/api\/workshop\/register/, /^console: .*409/]

const EXISTING = {
  code: 'VEHICLE_ALREADY_EXISTS',
  message: 'A vehicle with this VIN already exists.',
  vehicleId: 'veh-golf',
  plate: 'W-12345AB',
  make: 'VW',
  model: 'Golf VII',
  ownerName: 'Max Mustermann',
  ownerCustomerId: 'cust-max',
}

test.describe('AUT-1942/AUT-1961: Annahme mit vorhandener FIN', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('continues with the existing vehicle and its owner instead of creating a duplicate', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    const problems = watchForErrors(page, EXPECTED_409)
    await mockJson(page, '/api/workshop/orders/last-odometer', { odometer: null, recordedAt: null, orderNumber: null, source: null })
    await mockJson(page, '/api/workshop/orders/vehicle-open', { orders: [] })
    await mockJson(page, '/api/workshop/orders', { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } })
    await mockJson(page, '/api/vehicles/veh-golf/notices', { data: [], open_count: 0 })
    await mockJson(page, '/api/customers/cust-max', { id: 'cust-max', phone: null })
    await mockJson(page, '/api/vehicles/veh-golf', {
      id: 'veh-golf',
      make: 'VW',
      model: 'Golf VII',
      year: 2017,
      vin: 'ZFA31200000999001',
      plate: 'W-12345AB',
      customer: { id: 'cust-max', first_name: 'Max', last_name: 'Mustermann', block_level: 'NONE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
    })
    // Continuing with the found vehicle selects it on the existing-vehicle tab, which looks up its appointments
    // (AUT-1955) and searches its plate; unmocked, both answered 502 whenever they landed before the error check.
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } } })
        : route.fallback(),
    )
    await mockEmptyPayerProposal(page)
    await mockJson(page, '/api/workshop/search', { data: { vehicles: [], customers: [] }, meta: { total: 0, page: 1, limit: 0, totalPages: 0 } })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>)
      await route.fulfill({ status: 409, json: EXISTING })
    })
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, shopFormValues(oi, false))
    await dialog.getByRole('button', { name: oi.createOrder }).click()

    await expect(dialog.getByText('Max Mustermann').first()).toBeVisible()
    await expect(dialog.getByText('W-12345AB').first()).toBeVisible()
    expect(bodies).toHaveLength(1)
    expect(problems, 'console, page and network errors besides the expected 409').toEqual([])
    await testInfo.attach('intake-existing-vin-continue-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
