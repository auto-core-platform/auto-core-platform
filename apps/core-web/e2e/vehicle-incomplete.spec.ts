import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1882: a vehicle created from a booking request shows no invented data and a "complete it" notice. */
function vehicleWith(fields: { make: string; model: string; year: number }) {
  return {
    ...createMockVehicleListItem({ id: 'veh-incomplete', plate: 'W-1882QA', ...fields }),
    sales_orders: [],
    workshop_orders: [],
    invoices: [],
    customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
  }
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openVehicle(page: Page, vehicle: ReturnType<typeof vehicleWith>, language: 'de' | 'en') {
  await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

test.describe('Incomplete vehicle from a booking request (AUT-1882)', () => {
  for (const [language, copy] of [['de', deCommon], ['en', enCommon]] as const) {
    test(`${language} 375px: notice shown, no 0 or Unknown in the title`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 844 })
      await openVehicle(page, vehicleWith({ make: '', model: '', year: 0 }), language)

      await expect(page.getByTestId('vehicle-incomplete-notice')).toContainText(copy.vehicleIncomplete.title)
      const title = await page.getByRole('heading', { level: 1 }).innerText()
      expect(title).not.toMatch(/\b0\b|Unknown/)
      await expectNoPageScroll(page)
      await testInfo.attach(`vehicle-incomplete-notice-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('de 375px: a complete vehicle shows no notice', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 })
    await openVehicle(page, vehicleWith({ make: 'VW', model: 'Golf', year: 2018 }), 'de')
    await expect(page.getByTestId('vehicle-incomplete-notice')).toHaveCount(0)
    await testInfo.attach('vehicle-complete-no-notice-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
