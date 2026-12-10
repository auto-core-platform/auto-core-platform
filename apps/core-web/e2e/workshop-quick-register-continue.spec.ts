import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { openQuickRegisterDialog, watchForErrors } from './helpers/quick-register'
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

  test('opens the service dialog for the new vehicle and lists it instead of "no results"', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => {
      const q = new URL(route.request().url()).searchParams.get('q')
      const vehicles = q === VEHICLE.plate ? [VEHICLE] : []
      return route.fulfill({ status: 200, json: { data: { vehicles, customers: [] } } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) =>
      route.fulfill({ status: 201, json: VEHICLE }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-neu/notices'), (route) =>
      route.fulfill({ status: 200, json: { data: [], open_count: 0 } }),
    )
    const dialog = await openQuickRegisterDialog(page, deWorkshop.intakeDashboard.quickRegister, {
      [qr.vin]: VEHICLE.vin,
      [qr.plate]: VEHICLE.plate,
      [qr.make]: VEHICLE.make,
      [qr.model]: VEHICLE.model,
      [qr.firstName]: 'Erika',
      [qr.lastName]: 'Neukundin',
    })
    await dialog.getByRole('button', { name: qr.register }).click()

    await expect(page.getByRole('heading', { name: deWorkshop.startService.title })).toBeVisible()
    await expect(page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder)).toHaveValue(VEHICLE.plate)
    await expect(page.getByText(deWorkshop.intakeDashboard.noResults)).toHaveCount(0)
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('quick-register-continue-service-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
