import type { Page, Route } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { mockNoEmployees } from '../utils/mock-employees'

export const NOVA_SALE_VEHICLE_ID = 'vehicle-nova-import'

const stockVehicle = {
  id: NOVA_SALE_VEHICLE_ID,
  year: 2023,
  make: 'Skoda',
  model: 'Octavia',
  vin: null,
  plate: null,
  color: null,
  stock_status: 'IN_STOCK',
  inventory_role: 'DEALER',
  mileage: null,
  cost_basis: 20000,
  first_registration_date: '2023-03-01',
  co2_wltp_g_km: 128,
  reserved_for_customer_id: null,
  location_id: null,
  key_number: null,
  registration_certificate_no: null,
  ledger_entries: [],
  purchases: [],
  sales: [],
  workshop_orders: [],
}

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

/** Mocks a new vehicle sale for an import stock vehicle (default e2e session: nova capability on). */
export async function mockNovaSaleVehicle(page: Page): Promise<void> {
  await mockNoEmployees(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${NOVA_SALE_VEHICLE_ID}`), (route) => json(route, stockVehicle))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${NOVA_SALE_VEHICLE_ID}/notices`), (route) => json(route, { data: [], open_count: 0 }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${NOVA_SALE_VEHICLE_ID}/listing`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  )
}

export const novaSaleUrl = `/vehicle-stock/sales/new?vehicleId=${NOVA_SALE_VEHICLE_ID}`
