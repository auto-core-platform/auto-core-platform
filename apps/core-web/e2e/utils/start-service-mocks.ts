import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { mockScopeContextHandshake } from './scope-context-handshake'

export async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

/** AUT-4623: order dialogs ask for the payer of the picked vehicle; here none is stored on the car. */
export async function mockEmptyPayerProposal(page: Page) {
  await mockJson(page, '/api/workshop/payer-proposal', {
    proposed_customer_id: null, source: 'CUSTOMER', vehicle_payer: null, customer_default: null, expired: null,
  })
}

/** What an intake dialog reads once a vehicle is picked: no payer, no reading, no open order (AUT-4029). */
export async function mockEmptyLastOdometer(page: Page) {
  await mockEmptyPayerProposal(page)
  await mockJson(page, '/api/workshop/orders/vehicle-open', { orders: [] })
  await mockJson(page, '/api/workshop/orders/last-odometer', {
    odometer: null, recordedAt: null, orderNumber: null, source: null,
  })
}

/** The GET endpoints behind the vehicle detail page, where "Service starten" opens the dialog. */
export async function mockVehicleDetailRoutes(page: Page, vehicle: { id: string; customer: { id: string } }) {
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await mockScopeContextHandshake(page)
  await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, [])
  await mockJson(page, `/api/tyre-sets/by-vehicle/${vehicle.id}`, [])
  await mockJson(page, `/api/tyre-sets/by-customer/${vehicle.customer.id}`, [])
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockEmptyLastOdometer(page)
}
