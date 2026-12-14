import { expect, test, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_VEHICLES } from './helpers/de-vehicles'

/** AUT-2494: no open §57a order (empty body) must enable "§57a-Auftrag anlegen"; loading and errors explain themselves. */
const VEHICLE_ID = 'veh-pickerl-order-1'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const SESSION = {
  userId: 'user-1',
  email: 'admin@example.com',
  activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
  activeRole: 'ADMIN',
  activeSiteId: null,
  memberships: [],
  locale: 'de',
  effectiveLocale: 'de',
  defaultLocale: 'de',
  formatLocale: 'de-AT',
  effectiveCapabilities: null,
}

async function mockVehicle(page: Page, openOrder: (route: Route) => Promise<void>) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) => route.fulfill(json(SESSION)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}`), (route) =>
    route.fulfill(
      json({
        id: VEHICLE_ID,
        vin: 'WAUZZZ8V1GA000002',
        make: 'Audi',
        model: 'A3',
        year: 2018,
        license_plate: 'W-54321X',
        status: 'ACTIVE',
        first_registration_date: '2018-05-01',
        pickerl_due: { due_month: '2027-05', status: 'OK', rule_id: 'm1-legacy-pre-2027', warnings: [] },
        sales: [],
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
        customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' },
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) =>
    route.fulfill(json({ data: [], suggested_bill_to: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/inspection-records`), (route) =>
    route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/pickerl-open-order`), openOrder)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) =>
    route.fulfill(json({ data: [] })),
  )
}

async function sectionInView(page: Page) {
  const section = page.getByTestId('pickerl-section')
  await section.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  return section
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`AUT-2494 (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('WHEN no order is open and the API answers 200 with an empty body THEN "§57a-Auftrag anlegen" is enabled', async ({ page }, testInfo) => {
      await mockVehicle(page, (route) => route.fulfill({ status: 200, body: '' }))
      await page.goto(`/vehicles/${VEHICLE_ID}`)

      const section = await sectionInView(page)
      await expect(section.getByRole('button', { name: DE_VEHICLES.pickerlSection.createOrder })).toBeEnabled()
      await expect(section.getByRole('button', { name: DE_VEHICLES.pickerlSection.checkingOrder })).toHaveCount(0)
      await testInfo.attach(`pickerl-create-order-enabled-empty-body-de-${viewport.name}`, {
        body: await section.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the API answers 204 THEN "§57a-Auftrag anlegen" is enabled', async ({ page }, testInfo) => {
      await mockVehicle(page, (route) => route.fulfill({ status: 204 }))
      await page.goto(`/vehicles/${VEHICLE_ID}`)
      const section = await sectionInView(page)
      await expect(section.getByRole('button', { name: DE_VEHICLES.pickerlSection.createOrder })).toBeEnabled()
      await testInfo.attach(`pickerl-create-order-enabled-204-de-${viewport.name}`, {
        body: await section.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the check is still loading THEN the button is disabled and the reason stands below it', async ({ page }, testInfo) => {
      let release: () => void = () => {}
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      await mockVehicle(page, async (route) => {
        await gate
        await route.fulfill({ status: 200, body: '' })
      })
      await page.goto(`/vehicles/${VEHICLE_ID}`)

      const section = await sectionInView(page)
      await expect(section.getByRole('button', { name: DE_VEHICLES.pickerlSection.checkingOrder })).toBeDisabled()
      await expect(section.getByTestId('pickerl-order-checking-reason')).toBeVisible()
      await testInfo.attach(`pickerl-order-checking-reason-de-${viewport.name}`, {
        body: await section.screenshot(),
        contentType: 'image/png',
      })
      release()
      await expect(section.getByTestId('pickerl-order-checking-reason')).toHaveCount(0)
    })

    test('WHEN the check fails THEN a short error with retry shows and retry enables creating the order', async ({ page }, testInfo) => {
      let fail = true
      await mockVehicle(page, (route) =>
        fail ? route.fulfill({ status: 500, body: '{}' }) : route.fulfill({ status: 200, body: '' }),
      )
      await page.goto(`/vehicles/${VEHICLE_ID}`)

      const section = await sectionInView(page)
      const error = section.getByTestId('pickerl-order-error')
      await expect(error).toBeVisible()
      await expect(section.getByRole('button', { name: DE_VEHICLES.pickerlSection.checkingOrder })).toHaveCount(0)
      await testInfo.attach(`pickerl-order-check-error-de-${viewport.name}`, {
        body: await section.screenshot(),
        contentType: 'image/png',
      })

      fail = false
      await error.getByRole('button', { name: DE_VEHICLES.pickerlSection.orderCheckRetry }).click()
      await expect(section.getByRole('button', { name: DE_VEHICLES.pickerlSection.createOrder })).toBeEnabled()
      await expect(error).toHaveCount(0)
    })
  })
}
