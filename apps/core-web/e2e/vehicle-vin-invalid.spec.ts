import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

/** AUT-2261: the real VEHICLE_VIN_INVALID code reaches the inline VIN edit and shows its German text, not the generic HTTP_400 copy. */
const VIN_TEXT = deErrors.codes.VEHICLE_VIN_INVALID

const detail = {
  ...createMockVehicleListItem({ id: 'veh-audi', make: 'Audi', model: 'A4', plate: 'W-7741UA', vin: 'WAUZZZ8K9DA123456' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function mockVinRejected(page: Page, path: string, counter: { n: number }) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    counter.n += 1
    return route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ statusCode: 400, code: 'VEHICLE_VIN_INVALID', message: 'vin must be 17 characters of A-Z (without I, O, Q) and 0-9' }),
    })
  })
}


for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Vehicle VIN invalid at ${viewport.width}px (AUT-2261)`, () => {
    test.use({ viewport })

    test('WHEN the VIN is changed inline to 123 THEN the VEHICLE_VIN_INVALID text is shown', async ({ page }, testInfo) => {
      const patches = { n: 0 }
      await mockJson(page, `/api/vehicles/${detail.id}`, detail)
      await mockJson(page, `/api/vehicles/${detail.id}/parties`, { data: [], suggested_bill_to: null })
      await mockJson(page, `/api/vehicles/${detail.id}/inspection-records`, [])
      await mockJson(page, `/api/vehicles/${detail.id}/pickerl-open-order`, null)
      await mockJson(page, '/api/inspection-source-connections', { data: [] })
      await mockJson(page, '/api/me/sites', [])
      await mockJson(page, '/api/saved-views', [])
      await ensureDefaultScopeContextHandshake(page)
      await mockJson(page, `/api/vehicles/${detail.id}/notices`, { data: [] })
      await mockJson(page, `/api/tyre-sets/by-vehicle/${detail.id}`, [])
      await mockJson(page, `/api/tyre-sets/by-customer/${detail.customer.id}`, [])
      await mockVinRejected(page, `/api/vehicles/${detail.id}`, patches)
      await page.goto(`/vehicles/${detail.id}`)

      await page.getByRole('button', { name: detail.vin }).click()
      const input = page.getByRole('textbox', { name: deVehicles.detail.aria.vin })
      await input.fill('123')
      await input.press('Enter')

      await expect(page.getByText(VIN_TEXT).first()).toBeVisible()
      await expect(page.getByText(deErrors.codes.HTTP_400)).toHaveCount(0)
      expect(patches.n).toBe(1)
      await testInfo.attach(`vehicle-vin-invalid-inline-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
