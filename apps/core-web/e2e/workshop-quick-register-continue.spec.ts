import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const qr = deWorkshop.quickRegister

const VEHICLE = {
  id: 'veh-neu',
  vin: 'W0L0AHL4877000778',
  plate: 'W-777NEU',
  make: 'Opel',
  model: 'Astra',
  year: 2020,
  customer: { id: 'cust-neu', first_name: 'Erika', last_name: 'Neukundin', email: null },
}

test.describe('AUT-1950: Schnellanlage geht direkt in "Service starten"', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('search, Schnellanlage and Service starten create the order without a second search', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const searchTerms: string[] = []
    const orderBodies: Record<string, unknown>[] = []
    let registered = false
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', [])
    await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
    await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', bookings: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => {
      searchTerms.push(new URL(route.request().url()).searchParams.get('q') ?? '')
      const vehicles = registered ? [VEHICLE] : []
      return route.fulfill({ status: 200, json: { data: { vehicles, customers: [] } } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) => {
      registered = true
      return route.fulfill({ status: 201, json: VEHICLE })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ status: 200, json: { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } } })
      }
      if (route.request().method() !== 'POST') return route.fallback()
      orderBodies.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 201, json: { id: 'order-neu', order_number: 'WO-2026-0001' } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-neu/notices'), (route) =>
      route.fulfill({ status: 200, json: { data: [], open_count: 0 } }),
    )
    await new AutoCorePage(page, '').navigate('/workshop/intake')

    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill(VEHICLE.plate)
    await expect(page.getByText(deWorkshop.intakeDashboard.noResults)).toBeVisible()
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.registerNew }).click()
    const dialog = page.getByRole('dialog')
    const values = {
      [qr.vin]: VEHICLE.vin,
      [qr.plate]: VEHICLE.plate,
      [qr.make]: VEHICLE.make,
      [qr.model]: VEHICLE.model,
      [qr.year]: String(VEHICLE.year),
      [qr.firstName]: 'Erika',
      [qr.lastName]: 'Neukundin',
    }
    for (const [label, value] of Object.entries(values)) {
      await dialog.getByLabel(label, { exact: true }).fill(value)
    }
    await dialog.getByRole('button', { name: qr.register }).click()

    // Dialog 2 opens by itself: no new search, no click on the list.
    await expect(page.getByRole('heading', { name: deWorkshop.startService.title })).toBeVisible()
    await testInfo.attach('quick-register-continue-service-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByLabel(deWorkshop.startService.odometer, { exact: true }).fill('120000')
    await page.getByLabel(deWorkshop.startService.fuelLevel, { exact: true }).fill('50')
    await page.getByLabel(deWorkshop.startService.notes, { exact: true }).fill('Bremsen quietschen')
    await page.getByRole('button', { name: deWorkshop.startService.checkInLater, exact: true }).click()

    await expect(page.getByText(deWorkshop.startService.successCheckInLater.replace('{{orderNumber}}', 'WO-2026-0001'))).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(orderBodies).toHaveLength(1)
    expect(orderBodies[0]).toMatchObject({ vehicleId: 'veh-neu', customerId: 'cust-neu', odometer: 120000, fuelLevel: 50 })
    await expect(page.getByText('2020 Opel Astra')).toBeVisible()
    await expect(page.getByText(deWorkshop.intakeDashboard.noResults)).toHaveCount(0)
    expect(new Set(searchTerms), 'only the one typed search term').toEqual(new Set([VEHICLE.plate]))
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('quick-register-continue-result-list-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
