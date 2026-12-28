import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

/** AUT-4568: the stock car page loads the NoVA status (unknown without history) and its test drives (AUT-3595). */
export async function mockVehicleNovaStatus(page: Page, vehicleId: string) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${vehicleId}/nova-status`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'UNKNOWN', entries: [] }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${vehicleId}/test-drives`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
}
