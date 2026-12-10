import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'

const ORDER_ID = 'wo-online-1884'

const ONLINE_REQUEST = {
  receivedAt: '2026-12-05T09:30:00.000Z',
  appointmentTypeName: '§57a-Begutachtung',
  message: 'Bitte bis Freitag fertig',
  vehicleLabel: 'Skoda Octavia 2019',
}

function order(onlineBookingRequest: typeof ONLINE_REQUEST | null) {
  return {
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-0011',
      status: 'SCHEDULED',
      customer: createMockCustomer({ first_name: 'Susi', last_name: 'Sorglos' }),
      tasks: [{ id: 'task-1', title: '§57a Begutachtung', status: 'NOT_STARTED', lineItems: [] }],
    }),
    onlineBookingRequest,
  }
}

async function openOrder(page: Page, language: 'de' | 'en', onlineBookingRequest: typeof ONLINE_REQUEST | null) {
  await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), language)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, json: order(onlineBookingRequest) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/measurements`), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/inspection-device-sources'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [], bays: [createMockBay({ id: 'bay-1', name: 'Bay 01' })] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
}

for (const { width, height } of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`AUT-1884: online request origin on the order (${width}px)`, () => {
    test.use({ viewport: { width, height } })

    test('WHEN the order came from an online request THEN the header shows origin, date, type, message and vehicle (DE)', async ({ page }, testInfo) => {
      await openOrder(page, 'de', ONLINE_REQUEST)
      const badge = page.getByTestId('order-online-request')
      await expect(badge).toContainText('Online-Anfrage vom 05. Dez. 2026')
      await expect(badge).toContainText('Terminart: §57a-Begutachtung')
      await expect(badge).toContainText('Kundennachricht: Bitte bis Freitag fertig')
      await expect(badge).toContainText('Kundenangabe Fahrzeug: Skoda Octavia 2019')
      await expect(page.getByText('§57a Begutachtung').first()).toBeVisible()
      await testInfo.attach(`aut-1884-online-request-badge-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the language is English THEN the origin badge is English', async ({ page }, testInfo) => {
      await openOrder(page, 'en', ONLINE_REQUEST)
      const badge = page.getByTestId('order-online-request')
      await expect(badge).toContainText('Online request from')
      await expect(badge).toContainText('Appointment type: §57a-Begutachtung')
      await expect(badge).toContainText('Customer message: Bitte bis Freitag fertig')
      await testInfo.attach(`aut-1884-online-request-badge-en-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the order was created by staff THEN no origin badge is shown', async ({ page }, testInfo) => {
      await openOrder(page, 'de', null)
      await expect(page.getByRole('heading', { name: 'WO-2026-0011' })).toBeVisible()
      await expect(page.getByTestId('order-online-request')).toHaveCount(0)
      await testInfo.attach(`aut-1884-no-online-request-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
