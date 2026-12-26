import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCustomer, createMockCustomerDetailResponse, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'

/** AUT-2531: a customer that is not the holder of the vehicle gets a short, non-blocking hint (dialog and KVA). */
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'
const VEHICLE_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_HOLDER_ID = '33333333-3333-4333-8333-333333333333'
const ORDER_ID = 'order-holder-1'
const LINK = `/workshop/estimates?action=estimate.create&quoteCustomerId=${CUSTOMER_ID}&quoteVehicleId=${VEHICLE_ID}`
const HINT = { de: 'Kunde ist nicht Halter des Fahrzeugs', en: 'Customer is not the vehicle holder' }

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function mockApis(page: Page, holderId: string) {
  const posted: unknown[] = []
  await mockCursorList(page, { path: '/api/workshop/estimates', rows: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted.push(route.request().postDataJSON())
    return route.fulfill(
      json(
        { orderId: ORDER_ID, orderNumber: 'WO-2026-0900', estimateId: 'e1', estimateNumber: 'KV-2026-0011', version: 1, reused: false, estimateCreated: true, warnings: ['CUSTOMER_NOT_VEHICLE_HOLDER'] },
        201,
      ),
    )
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates/quote-target'), (route) => route.fulfill(json({ target: 'NEW_ORDER' })))
  // The customer owns no vehicle: the vehicle of the link belongs to someone else (or to the customer itself).
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
    route.fulfill(
      json(
        createMockCustomerDetailResponse({
          id: CUSTOMER_ID,
          first_name: 'Max',
          last_name: 'Mustermann',
          vehicles: holderId === CUSTOMER_ID ? ([{ id: VEHICLE_ID, make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345AB', vin: null }] as never) : [],
        }),
      ),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}`), (route) =>
    route.request().method() === 'GET'
      ? route.fulfill(json({ ...createMockVehicleListItem({ id: VEHICLE_ID, year: 2019, make: 'VW', model: 'Golf', plate: 'W-12345AB' }), customer_id: holderId }))
      : route.fallback(),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(
      json(
        createMockWorkshopOrder({
          id: ORDER_ID,
          order_number: 'WO-2026-0900',
          status: 'INTAKE',
          customer: createMockCustomer({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Mustermann' }),
          vehicle_id: VEHICLE_ID,
          vehicle: { id: VEHICLE_ID, make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345AB' },
          tasks: [],
        } as never),
      ),
    ),
  )
  return posted
}

test.describe('Kunde nicht Halter des Fahrzeugs (AUT-2531)', () => {
  for (const { lang, width } of [
    { lang: 'de', width: 1280 },
    { lang: 'de', width: 375 },
    { lang: 'en', width: 1280 },
  ] as const) {
    test(`dialog shows the hint and still creates (${lang}, ${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
      if (lang === 'en') await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
      const posted = await mockApis(page, OTHER_HOLDER_ID)
      await new AutoCorePage(page, '').navigate(LINK)

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('vehicle-holder-hint')).toHaveText(HINT[lang])
      const submit = dialog.getByRole('button', { name: lang === 'de' ? 'Auftrag mit KVA anlegen' : 'Create order with estimate' })
      await expect(submit).toBeEnabled()
      await attach(testInfo, `estimate-new-not-holder-hint-${lang}-${width}`, page)

      await submit.click()
      await expect.poll(() => posted).toEqual([{ customerId: CUSTOMER_ID, vehicleId: VEHICLE_ID, requested_by_customer: true }])
    })
  }

  test('no hint when the customer is the holder (de, 1280px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockApis(page, CUSTOMER_ID)
    await new AutoCorePage(page, '').navigate(LINK)

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('combobox', { name: 'Fahrzeug' })).toContainText('W-12345AB')
    await expect(dialog.getByTestId('vehicle-holder-hint')).toHaveCount(0)
    await attach(testInfo, 'estimate-new-holder-no-hint-de-1280', page)
  })

  test('KVA of such an order shows the same hint (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockApis(page, OTHER_HOLDER_ID)
    await new AutoCorePage(page, '').navigate(`/workshop/orders/${ORDER_ID}`)

    const hint = page.getByTestId('vehicle-holder-hint')
    await expect(hint).toHaveText(HINT.de)
    // The screenshot shows the hint together with the KVA card below it.
    const title = page.getByText('Kostenvoranschlag', { exact: true }).first()
    await title.scrollIntoViewIfNeeded()
    await expect(hint).toBeInViewport()
    await expect(title).toBeInViewport()
    await attach(testInfo, 'estimate-card-not-holder-hint-de-375', page)
  })

  test('KVA of the holder shows no hint (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockApis(page, CUSTOMER_ID)
    await new AutoCorePage(page, '').navigate(`/workshop/orders/${ORDER_ID}`)

    await expect(page.getByText('WO-2026-0900').first()).toBeVisible()
    await expect(page.getByTestId('vehicle-holder-hint')).toHaveCount(0)
    // The screenshot shows the KVA card with nothing above it.
    const title = page.getByText('Kostenvoranschlag', { exact: true }).first()
    await title.scrollIntoViewIfNeeded()
    await expect(title).toBeInViewport()
    await attach(testInfo, 'estimate-card-holder-no-hint-de-375', page)
  })
})
