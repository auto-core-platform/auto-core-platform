import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { DE_VEHICLES } from './helpers/de-vehicles'

const MISSING_SENTENCE = 'Fälligkeit kann nicht berechnet werden'

function partyOf(id: string, role: string, customer: ReturnType<typeof createMockCustomer>) {
  return {
    id, vehicle_id: 'v', customer_id: customer.id, role, valid_from: '2026-01-01', valid_to: null,
    source: 'MANUAL', notes: null, is_active: true,
    customer: {
      id: customer.id, type: 'PRIVATE', company_name: null,
      first_name: customer.first_name, last_name: customer.last_name,
    },
    createdAt: '2026-01-01T08:00:00.000Z', updatedAt: '2026-01-01T08:00:00.000Z',
  }
}

async function openVehicle(page: Page, width: number, roles: Array<{ role: string; customer: ReturnType<typeof createMockCustomer> }>, vehicleCustomer: ReturnType<typeof createMockCustomer>) {
  await ensureDefaultScopeContextHandshake(page)
  await page.setViewportSize({ width, height: 900 })
  const vehicle = {
    ...createMockVehicleListItem({ make: 'Ford', model: 'Focus', year: 2018, plate: 'FD-2259' }),
    first_registration_date: null,
    sales_orders: [], workshop_orders: [], invoices: [],
    customer: vehicleCustomer,
    pickerl_due: { due_month: null, status: 'UNKNOWN', rule_id: 'm1-legacy-pre-2027', warnings: [{ code: 'FIRST_REGISTRATION_MISSING', message: 'x' }], last_inspected_on: null },
  }
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const quiet: Array<[string, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    ['/api/inspection-source-connections', { data: [] }],
    [`/api/vehicles/${vehicle.id}/inspection-records`, []],
    [`/api/vehicles/${vehicle.id}/notices`, { data: [] }],
    [`/api/vehicles/${vehicle.id}/pickerl-open-order`, null],
    [`/api/tyre-sets/by-vehicle/${vehicle.id}`, []],
    [`/api/tyre-sets/by-customer/${vehicleCustomer.id}`, []],
  ]
  for (const [path, body] of quiet) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => route.fulfill(json(vehicle)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/parties`), (route) =>
    route.fulfill(json({
      data: roles.map((entry, index) => partyOf(`party-${index}`, entry.role, entry.customer)),
      suggested_bill_to: null,
    })),
  )
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByTestId('vehicle-customer-link')).toBeVisible()
}

test.describe('Vehicle detail compact texts (AUT-2259)', () => {
  const person = createMockCustomer({ id: 'cust-same', first_name: 'Andrea', last_name: 'Steiner' })

  for (const width of [375, 1280]) {
    test(`WHEN Kunde, Hauptkontakt and Halter are the same person THEN the name shows once and the missing-registration sentence is gone (${width})`, async ({ page }, testInfo) => {
      await openVehicle(page, width, [{ role: 'OWNER', customer: person }], person)

      await expect(page.getByRole('link', { name: 'Andrea Steiner' })).toHaveCount(1)
      await expect(page.getByText(DE_VEHICLES.pickerlSection.missingFirstRegistration, { exact: true })).toBeVisible()
      await expect(page.getByText(MISSING_SENTENCE)).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
      await page.getByTestId('vehicle-customer-link').scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2259-vehicle-same-person-once-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`WHEN Kunde, Halter and Fahrer are different people THEN each name still shows once (${width})`, async ({ page }, testInfo) => {
      const owner = createMockCustomer({ id: 'cust-owner', first_name: 'Berta', last_name: 'Holzer' })
      const driver = createMockCustomer({ id: 'cust-driver', first_name: 'Carl', last_name: 'Maier' })
      await openVehicle(page, width, [{ role: 'OWNER', customer: owner }, { role: 'DRIVER', customer: driver }], person)

      for (const name of ['Andrea Steiner', 'Berta Holzer', 'Carl Maier']) {
        await expect(page.getByRole('link', { name })).toHaveCount(1)
      }
      await page.getByRole('link', { name: 'Berta Holzer' }).scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2259-vehicle-different-people-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }
})
