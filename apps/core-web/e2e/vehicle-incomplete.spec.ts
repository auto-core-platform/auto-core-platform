import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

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

async function mockShell(page: Page) {
  await ensureDefaultScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
}

async function openVehicle(page: Page, vehicle: ReturnType<typeof vehicleWith>, language: 'de' | 'en') {
  await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
  await mockShell(page)
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [] })
  await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

test.describe('Incomplete vehicle from a booking request (AUT-1882)', () => {
  for (const [language, copy] of [['de', deCommon], ['en', enCommon]] as const) {
    test(`${language} 375px: notice shown, no 0 or Unknown in the title`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 844 })
      const errors = trackErrors(page)
      await openVehicle(page, vehicleWith({ make: '', model: '', year: 0 }), language)

      await expect(page.getByTestId('vehicle-incomplete-notice')).toContainText(copy.vehicleIncomplete.title)
      const title = await page.getByRole('heading', { level: 1 }).innerText()
      expect(title).not.toMatch(/\b0\b|Unknown/)
      await expectNoPageScroll(page)
      await page.waitForLoadState('networkidle')
      expect(errors).toEqual([])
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

  for (const [language, copy] of [['de', deCommon], ['en', enCommon]] as const) {
    test(`${language} 375px: the order shows the notice with a link to the vehicle, no 0 in the vehicle line`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = trackErrors(page)
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
      const orderId = 'wo-incomplete-vehicle'
      const order = createMockWorkshopOrder({
        id: orderId,
        order_number: 'WO-2026-1882',
        status: 'SCHEDULED',
        customer: createMockCustomer({ id: 'cust-orderer', first_name: 'Max', last_name: 'Muster' }),
        vehicle: { id: 'veh-incomplete', make: '', model: '', year: 0, vin: null, plate: 'W-1882QA' },
      })
      // Registered first = lowest priority: every endpoint of the order page this test does not care about answers empty.
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/.*/), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], items: [] }) }),
      )
      await mockShell(page)
      await mockJson(page, `/api/workshop/orders/${orderId}`, order)
      await mockJson(page, `/api/workshop/orders/${orderId}/estimates`, { data: [] })
      await mockJson(page, `/api/workshop/orders/${orderId}/communications`, { data: [] })
      await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: [] })
      await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${orderId}`)

      const notice = page.getByTestId('vehicle-incomplete-notice')
      await expect(notice).toContainText(copy.vehicleIncomplete.title)
      const link = notice.getByRole('link', { name: copy.vehicleIncomplete.action })
      await expect(link).toHaveAttribute('href', '/vehicles/veh-incomplete')
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      // AUT-2333: the vehicle in the header is its plate alone, no "0" and no empty label beside it; the plate leads to it.
      const headerLine = page.getByTestId('order-fact-vehicle')
      await expect(headerLine).toBeVisible()
      await expect(headerLine.getByRole('link')).toHaveText('W-1882QA')
      await expect(headerLine).not.toContainText(/·|(^|\s)0(\s|$)/)
      await expect(page.getByTestId('order-fact-customer')).toContainText('Max Muster')
      await headerLine.scrollIntoViewIfNeeded()
      await testInfo.attach(`order-header-no-dangling-separator-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await expectNoPageScroll(page)
      await page.waitForLoadState('networkidle')
      expect(errors).toEqual([])
      await notice.scrollIntoViewIfNeeded()
      await testInfo.attach(`order-vehicle-incomplete-notice-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
