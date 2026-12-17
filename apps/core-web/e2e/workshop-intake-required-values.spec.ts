import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'

/** AUT-2464: the intake dialog names why "Auftrag anlegen" is disabled and refuses out-of-range km and fuel. */
const VEHICLE = {
  id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-2464',
  customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
}
const PERMISSIONS = ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create']

async function openDialog(page: Page, viewport = { width: 1280, height: 900 }) {
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), PERMISSIONS)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
    route.fulfill({ json: { data: { vehicles: [VEHICLE], customers: [] } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) => route.fulfill({ json: VEHICLE }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-1'), (route) => route.fulfill({ json: { id: 'cus-1', phone: null } }))
  await page.route(/\/api\/vehicles\/veh-1\/notices/, (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { data: [], total: 0, page: 1, pageSize: 50 } })
      : route.fallback(),
  )
  await mockEmptyLastOdometer(page)
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Skoda')
  await page.getByRole('button', { name: 'Annehmen', exact: true }).click()
}

test.describe('AUT-2464: Auftrag anlegen nennt den Grund', () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 800 }]) {
    test(`WHEN Tankfüllung is empty THEN the button is disabled with a visible reason (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openDialog(page, viewport)
      const create = page.getByRole('dialog').getByRole('button', { name: 'Auftrag anlegen', exact: true })
      await expect(create).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText('Kilometerstand eingeben')
      await page.getByLabel('Kilometerstand (km)', { exact: true }).fill('84500')
      await expect(page.getByTestId('disabled-reason')).toHaveText('Tankfüllung (%) eingeben')
      await expect(create).toBeDisabled()
      await create.scrollIntoViewIfNeeded()
      await testInfo.attach(`intake-disabled-reason-fuel-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByLabel('Tankfüllung (%)', { exact: true }).fill('50')
      await expect(create).toBeEnabled()
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      expect(errors).toEqual([])
    })
  }

  test('WHEN Tankfüllung is 999 or km is negative THEN the field names the problem and nothing is sent', async ({ page }, testInfo) => {
    let sent = 0
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      sent += 1
      return route.fulfill({ status: 201, json: { id: 'o-1', order_number: 'WO-1', tasks: [] } })
    })
    await openDialog(page)
    const fuel = page.getByLabel('Tankfüllung (%)', { exact: true })
    const km = page.getByLabel('Kilometerstand (km)', { exact: true })
    await km.fill('-5')
    await expect(page.getByText('Kilometerstand darf nicht negativ sein')).toBeVisible()
    await km.fill('84500')
    await fuel.fill('999')
    await expect(page.getByText('Tankfüllung muss zwischen 0 und 100 % liegen')).toBeVisible()
    await expect(fuel).toHaveValue('999')
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Auftrag anlegen', exact: true })).toBeDisabled()
    await testInfo.attach('intake-fuel-out-of-range-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(sent).toBe(0)
  })
})
