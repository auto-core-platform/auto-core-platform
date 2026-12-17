import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import DE_WORKSHOP from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'

/** AUT-1952: the intake leads into the vehicle check-in; km/fuel are entered once. */
const ORDER_ID = 'order-aut1952'
const E2E_SITE_ID = 'e2e-site-1'
const PERMISSIONS = ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create', 'invoice.read']
const SEARCH_RESULT = {
  data: {
    vehicles: [
      {
        id: 'veh-1', year: 2020, make: 'VW', model: 'Golf', vin: 'WVWZZZ1KZAW000001', plate: 'W-12345AB',
        customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
      },
    ],
    customers: [],
  },
}

function json(body: unknown, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) }
}

function checkInRecord(status: 'DRAFT' | 'COMPLETED') {
  return {
    id: '52000000-0000-4000-8000-000000000001', workshop_order_id: ORDER_ID, status, revision: 1,
    condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [] as string[],
    odometer: null, fuel_level: null, inspection_id: null, content_sha256: null, completed_at: null,
    pdf_sha256: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }
}

async function mockWorkshop(page: Page, checkInStatus: 'DRAFT' | 'COMPLETED' = 'DRAFT') {
  const order = {
    ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-1952', status: checkInStatus === 'COMPLETED' ? 'IN_PROGRESS' : 'INTAKE' }),
    odometer: 88000, fuel_level: 60,
  }
  await page.addInitScript(([p, site]) => {
    window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p))
    window.localStorage.setItem('e2e-active-site-id', site as string)
  }, [PERMISSIONS, E2E_SITE_ID] as const)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill(json(SEARCH_RESULT)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-1'), (route) => route.fulfill({ json: { id: 'cus-1', phone: null } }))
  await mockEmptyLastOdometer(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill(json(order, 201))
      : route.fulfill(json(createMockListResponse([]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => {
    const method = route.request().method()
    if (method === 'PATCH') return route.fulfill(json({ ...checkInRecord('DRAFT'), revision: 2, odometer: 88000, fuel_level: 60 }))
    return route.fulfill(json(checkInRecord(checkInStatus), method === 'POST' ? 201 : 200))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/inspection`), (route) => route.fulfill({ status: 404 }))
  for (const sub of ['estimates', 'mechanic-findings', 'communications']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/${sub}`), (route) => route.fulfill(json([])))
  }
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) => route.fulfill(json([])))
  await page.route(/\/api\/vehicles\/[^/]+\/(notices|inspection-records)/, (route) => route.fulfill(json({ data: [] })))
  await page.route(/\/api\/vehicles\/[^/?]+$/, (route) => route.fulfill(json(SEARCH_RESULT.data.vehicles[0])))
  await page.route(/\/api\/(workshop-orders\/(order-aut1952\/(measurements|tyre-measurements(\/media)?)|inspection-device-sources)|settings\/catalog-providers)/, (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) => route.fulfill(json({})))
}

async function startService(page: Page, buttonName: string) {
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Golf')
  await page.getByRole('button', { name: 'Annehmen', exact: true }).first().click()
  await page.getByPlaceholder(DE_WORKSHOP.orderIntake.odometerPlaceholder).fill('88000')
  await page.getByPlaceholder(DE_WORKSHOP.orderIntake.fuelPlaceholder).fill('60')
  await page.getByRole('dialog').getByRole('button', { name: buttonName, exact: true }).click()
}

test.describe('AUT-1952: Annahme führt in den Check-in', () => {
  test('WHEN Annehmen THEN the check-in opens with km and fuel prefilled (tablet)', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 768, height: 1024 })
    await mockWorkshop(page)
    await startService(page, DE_WORKSHOP.orderIntake.createOrder)

    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}/check-in$`))
    await expect(page.locator('#check-in-odometer')).toHaveValue('88000')
    await expect(page.locator('#check-in-fuel')).toHaveValue('60')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1952-check-in-prefilled-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Check-in später THEN the intake stays and the order marks the open check-in (phone)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    await mockWorkshop(page)
    await startService(page, DE_WORKSHOP.orderIntake.checkInLater)

    await expect(page).toHaveURL(/\/workshop\/intake$/)
    await expect(page.getByText(DE_WORKSHOP.orderIntake.successCheckInLater.replace('{{orderNumber}}', 'WO-2026-1952'))).toBeVisible()
    await testInfo.attach('aut-1952-check-in-later-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.goto(`/workshop/orders/${ORDER_ID}`)
    // AUT-2721: the open check-in is a row of the order info; the header's next-step line points there too.
    const row = page.getByTestId('order-check-in-open')
    await expect(row).toContainText(DE_WORKSHOP.orderHeader.checkIn.open)
    await expect(row.getByRole('link', { name: DE_WORKSHOP.orderHeader.checkIn.continue })).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}/check-in`)
    expect((await row.getByRole('link').boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(errors).toEqual([])
    await row.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1952-order-check-in-open-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the check-in is completed THEN the order shows no open marker', async ({ page }, testInfo) => {
    await mockWorkshop(page, 'COMPLETED')
    await page.goto(`/workshop/orders/${ORDER_ID}`)
    await expect(page.locator('#order-checkout').getByRole('button', { name: DE_WORKSHOP.checkout.primaryAction })).toBeVisible()
    await expect(page.getByTestId('workshop-order-check-in-link')).toHaveCount(0)
    await expect(page.getByTestId('order-check-in-open')).toHaveCount(0)
    await testInfo.attach('aut-1952-order-check-in-done-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
