import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockCustomer, createMockFinanceSettings, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'

const ORDER_ID = 'wo-online-1884'

const ONLINE_REQUEST = {
  receivedAt: '2026-12-05T09:30:00.000Z',
  appointmentTypeName: '§57a-Begutachtung',
  message: 'Bitte bis Freitag fertig',
  vehicleLabel: 'Skoda Octavia 2019',
}

const CATALOG_PROVIDER_SETTINGS = { oemConcerns: [] }

type OnlineRequest = typeof ONLINE_REQUEST & { requester?: { name: string; phone: string | null } | null }

function order(onlineBookingRequest: OnlineRequest | null, callbackPhone: string | null = null, notes: string | null = null) {
  return {
    notes,
    callback_phone: callbackPhone,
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

/** Console errors, page errors, failed requests and unmocked API answers >= 400 all count as problems. */
function trackBrowserProblems(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  return problems
}

async function openOrder(page: Page, language: 'de' | 'en', onlineBookingRequest: OnlineRequest | null, callbackPhone: string | null = null, notes: string | null = null) {
  await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), language)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, json: order(onlineBookingRequest, callbackPhone, notes) }),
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
  // Side panels of the order page, answered empty so the problem guard sees only real errors.
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) => route.fulfill({ json: createMockFinanceSettings() }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/settings/catalog-providers'), (route) => route.fulfill({ json: CATALOG_PROVIDER_SETTINGS }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-123'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) => route.fulfill({ json: createMockVehicle({ id: 'veh-123' }) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123/inspection-records'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/vehicles\/veh-123\/notices/), (route) => route.fulfill({ json: { data: [], items: [] } }))
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
}

for (const { width, height } of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`AUT-1884: online request origin on the order (${width}px)`, () => {
    test.use({ viewport: { width, height } })

    test('WHEN the order came from an online request THEN the header shows origin, date, type, message and vehicle (DE)', async ({ page }, testInfo) => {
      const problems = trackBrowserProblems(page)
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
      expect(problems).toEqual([])
    })

    test('WHEN the language is English THEN the origin badge is English', async ({ page }, testInfo) => {
      const problems = trackBrowserProblems(page)
      await openOrder(page, 'en', ONLINE_REQUEST)
      const badge = page.getByTestId('order-online-request')
      await expect(badge).toContainText('Online request from')
      await expect(badge).toContainText('Appointment type: §57a-Begutachtung')
      await expect(badge).toContainText('Customer message: Bitte bis Freitag fertig')
      await testInfo.attach(`aut-1884-online-request-badge-en-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })

    for (const [language, label] of [['de', 'Angefragt von'], ['en', 'Requested by']] as const) {
      test(`AUT-3778: WHEN name and number differ from the customer THEN the order shows who asked and the callback number (${language})`, async ({ page }, testInfo) => {
        const problems = trackBrowserProblems(page)
        const requester = { name: 'Petra Mustermann', phone: '+43 699 11122233' }
        await openOrder(page, language, { ...ONLINE_REQUEST, requester }, requester.phone)
        await expect(page.getByTestId('order-online-request')).toContainText(`${label} Petra Mustermann · +43 699 11122233`)
        await expect(page.getByRole('link', { name: requester.phone })).toHaveAttribute('href', 'tel:+4369911122233')
        await testInfo.attach(`aut-3778-order-requester-${language}-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        expect(problems).toEqual([])
      })
    }

    test('AUT-3778: WHEN a request was added to this order THEN the internal note names who asked, with the number', async ({ page }, testInfo) => {
      const problems = trackBrowserProblems(page)
      const note = 'Online-Buchungsanfrage: Service: Wann ist das Auto fertig? · Angefragt von Petra Mustermann · +43 699 11122233'
      await openOrder(page, 'de', null, '+43 699 11122233', note)
      const line = page.getByText(note)
      await line.scrollIntoViewIfNeeded()
      await expect(line).toBeVisible()
      await testInfo.attach(`aut-3778-order-attach-note-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })

    test('AUT-3778: WHEN the request matches the customer THEN no requester line is shown', async ({ page }, testInfo) => {
      const problems = trackBrowserProblems(page)
      await openOrder(page, 'de', { ...ONLINE_REQUEST, requester: null })
      await expect(page.getByTestId('order-online-request')).toContainText('Terminart')
      await expect(page.getByTestId('order-online-request')).not.toContainText('Angefragt von')
      await testInfo.attach(`aut-3778-order-no-requester-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })
  })
}
