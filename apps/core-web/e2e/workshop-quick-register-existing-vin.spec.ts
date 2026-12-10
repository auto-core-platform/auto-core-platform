import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { openQuickRegisterDialog, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const qr = deWorkshop.quickRegister
/** The one expected 409 of the flow and the browser's console line for that same request. */
const EXPECTED_409 = [/^409: .*\/api\/workshop\/register/, /^console: .*409/]

async function openDialog(page: Page) {
  return openQuickRegisterDialog(page, deWorkshop.intakeDashboard.quickRegister, {
    [qr.vin]: 'W0L0AHL4877000778',
    [qr.plate]: 'W-778NEU',
    [qr.make]: 'Opel',
    [qr.model]: 'Astra',
    [qr.year]: '2015',
    [qr.firstName]: 'Erika',
    [qr.lastName]: 'Neukundin',
    [qr.phone]: '0676 5550001',
  })
}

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

test.describe('AUT-1942: Schnellanlage mit vorhandener FIN', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  async function submitWithExistingVin(page: Page, bodies: Record<string, unknown>[]) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${EXISTING.ownerCustomerId}`), (route) =>
      route.fulfill({ status: 200, json: { id: EXISTING.ownerCustomerId, phone: null } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${EXISTING.vehicleId}/notices`), (route) =>
      route.fulfill({ status: 200, json: { data: [], open_count: 0 } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>
      bodies.push(body)
      if (body.confirmOwnerChange) await route.fulfill({ status: 201, json: { id: 'veh-golf' } })
      else await route.fulfill({ status: 409, json: EXISTING })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-golf/notices'), (route) =>
      route.fulfill({ status: 200, json: { data: [], open_count: 0 } }),
    )
    const dialog = await openDialog(page)
    await dialog.getByRole('button', { name: qr.register }).click()
    const panel = dialog.getByTestId('quick-register-existing')
    await expect(panel).toContainText('VW Golf VII, W-12345AB')
    await expect(panel).toContainText('Max Mustermann')
    await expect(panel).toBeInViewport()
    return { dialog, panel }
  }

  test('shows the existing vehicle with owner and changes nothing', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    const problems = watchForErrors(page, EXPECTED_409)
    await submitWithExistingVin(page, bodies)

    expect(problems, 'console, page and network errors').toEqual([])
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('confirmOwnerChange')
    await expect(page.getByRole('button', { name: qr.useExisting })).toBeVisible()
    await expect(page.getByRole('button', { name: qr.changeOwner })).toBeVisible()
    await testInfo.attach('quick-register-existing-vin-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('uses the existing vehicle and continues with the service dialog', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    const problems = watchForErrors(page, EXPECTED_409)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-golf/notices'), (route) =>
      route.fulfill({ status: 200, json: { data: [], open_count: 0 } }),
    )
    await submitWithExistingVin(page, bodies)
    await page.getByRole('button', { name: qr.useExisting }).click()

    await expect(page.getByRole('heading', { name: deWorkshop.startService.title })).toBeVisible()
    expect(bodies).toHaveLength(1)
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('quick-register-existing-vin-use-vehicle-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('changes the owner only after explicit confirmation', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    const problems = watchForErrors(page, EXPECTED_409)
    await submitWithExistingVin(page, bodies)
    await page.getByRole('button', { name: qr.changeOwner }).click()

    const toast = page.getByText(qr.success)
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    expect(problems, 'console, page and network errors').toEqual([])
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).toMatchObject({ confirmOwnerChange: true })
    await testInfo.attach('quick-register-existing-vin-owner-changed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
