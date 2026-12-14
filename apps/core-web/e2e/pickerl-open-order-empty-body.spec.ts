import { expect, test, type Page, type Route } from '@playwright/test'
import { mockPickerlVehicleDetail, pickerlSectionInView } from './helpers/pickerl-vehicle-detail-mocks'
import { DE_VEHICLES } from './helpers/de-vehicles'

/** AUT-2494: no open §57a order (empty body) must enable "§57a-Auftrag anlegen"; loading and errors explain themselves. */
const VEHICLE_ID = 'veh-pickerl-order-1'

const OPEN_ORDER = { id: 'order-57a', order_number: 'WO-2026-0010', is_active_site: true }

function mockVehicle(page: Page, openOrder: (route: Route) => Promise<void>) {
  return mockPickerlVehicleDetail(page, {
    vehicleId: VEHICLE_ID,
    firstRegistrationDate: '2018-05-01',
    pickerlDue: { due_month: '2027-05', status: 'OK', rule_id: 'm1-legacy-pre-2027', warnings: [] },
    openOrder,
  })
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

      const section = await pickerlSectionInView(page)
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
      const section = await pickerlSectionInView(page)
      await expect(section.getByRole('button', { name: DE_VEHICLES.pickerlSection.createOrder })).toBeEnabled()
      await testInfo.attach(`pickerl-create-order-enabled-204-de-${viewport.name}`, {
        body: await section.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN an open order exists THEN the block offers "§57a-Auftrag öffnen" and not "anlegen"', async ({ page }, testInfo) => {
      await mockVehicle(page, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(OPEN_ORDER) }),
      )
      await page.goto(`/vehicles/${VEHICLE_ID}`)

      const section = await pickerlSectionInView(page)
      await expect(section.getByRole('button', { name: DE_VEHICLES.pickerlSection.openOrder })).toBeEnabled()
      await expect(section.getByRole('button', { name: DE_VEHICLES.pickerlSection.createOrder })).toHaveCount(0)
      await testInfo.attach(`pickerl-open-order-offered-de-${viewport.name}`, {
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

      const section = await pickerlSectionInView(page)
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

      const section = await pickerlSectionInView(page)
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
