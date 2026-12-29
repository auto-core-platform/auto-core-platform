import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import DE_WORKSHOP from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { mockCheckInPage } from './utils/check-in-mocks'

/** AUT-1952: the intake leads into the vehicle check-in; km/fuel are entered once. */
const ORDER_ID = 'order-aut1952'
const E2E_SITE_ID = 'e2e-site-1'
const PERMISSIONS = ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create', 'workshop.check_in.read', 'invoice.read']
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
  await mockCheckInPage(page, order, SEARCH_RESULT.data.vehicles[0], checkInStatus)
}

async function startService(page: Page, buttonName: string) {
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Golf')
  await page.getByRole('button', { name: 'Annehmen', exact: true }).first().click()
  await page.getByLabel(DE_WORKSHOP.orderIntake.odometerPlaceholder, { exact: true }).fill('88000')
  await page.getByLabel(DE_WORKSHOP.orderIntake.fuelPlaceholder, { exact: true }).fill('60')
  await page.getByRole('dialog').getByRole('button', { name: buttonName, exact: true }).click()
}

test.describe('AUT-1952: Annahme führt in den Check-in', () => {
  test('WHEN Annehmen THEN the check-in opens with km and fuel prefilled (tablet)', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 768, height: 1024 })
    await mockWorkshop(page)
    await startService(page, DE_WORKSHOP.orderIntake.createOrder)

    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}/check-in$`))
    await expect(page.locator('#check-in-odometer')).toHaveValue('88.000')
    await expect(page.locator('#check-in-fuel')).toHaveValue('60')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1952-check-in-prefilled-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Check-in später THEN the intake stays and the order offers the open check-in as its main action (phone)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    await mockWorkshop(page)
    await startService(page, DE_WORKSHOP.orderIntake.checkInLater)

    await expect(page).toHaveURL(/\/workshop\/intake$/)
    await expect(page.getByText(DE_WORKSHOP.orderIntake.successCheckInLater.replace('{{orderNumber}}', 'WO-2026-1952'))).toBeVisible()
    await testInfo.attach('aut-1952-check-in-later-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.goto(`/workshop/orders/${ORDER_ID}`)
    const checkIn = page.getByTestId('workshop-order-main-action').getByTestId('workshop-order-check-in-link')
    await expect(checkIn).toHaveText(DE_WORKSHOP.orderHeader.startCheckIn)
    await expect(checkIn).toHaveAttribute('href', new RegExp(`/workshop/orders/${ORDER_ID}/check-in`))
    expect(errors).toEqual([])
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

  test('WHEN km and fuel are not readable THEN intake and signature pass without a number (phone)', async ({ page }, testInfo) => {
    test.setTimeout(60_000)
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    await mockWorkshop(page)
    // Completing the Annahme needs the check-in rights on top of the intake rights.
    await page.addInitScript((permissions) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(permissions)), [...PERMISSIONS, 'workshop.check_in.edit', 'workshop.check_in.complete'])
    const created: Record<string, unknown>[] = []
    let completed = false
    const checkIn = {
      id: '52000000-0000-4000-8000-000000003912', workshop_order_id: ORDER_ID, status: 'DRAFT', revision: 1,
      condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
      damage_markers_json: [], items_left: '', key_count: 1, warning_lights: [],
      odometer: null, fuel_level: null, odometer_unreadable: true, fuel_level_unreadable: true,
      inspection_id: null, content_sha256: null, completed_at: null, pdf_sha256: null,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }
    const order = (path: string) => AutoCorePage.apiRouteMatcher(`/api/workshop/orders${path}`)
    await page.route(order(''), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      created.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fallback()
    })
    await page.route(order(`/${ORDER_ID}/check-in`), (route) => route.fulfill(json(checkIn, route.request().method() === 'POST' ? 201 : 200)))
    await page.route(order(`/${ORDER_ID}/check-in/media`), (route) =>
      route.fulfill(json(route.request().method() === 'POST' ? { id: 'media-signature', purpose: 'CHECK_IN_SIGNATURE', preview_url: null } : { data: [] })),
    )
    await page.route(order(`/${ORDER_ID}/check-in/complete`), (route) => {
      completed = true
      return route.fulfill(json({ ...checkIn, status: 'COMPLETED' }))
    })

    await page.goto('/workshop/intake')
    await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Golf')
    await page.getByRole('button', { name: 'Annehmen', exact: true }).first().click()
    const submit = page.getByRole('dialog').getByRole('button', { name: DE_WORKSHOP.orderIntake.createOrder, exact: true })
    await expect(submit).toBeDisabled()
    await page.getByRole('checkbox', { name: DE_WORKSHOP.orderIntake.unreadableOdometer }).check()
    await page.getByRole('checkbox', { name: DE_WORKSHOP.orderIntake.unreadableFuel }).check()
    await submit.click()

    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}/check-in$`))
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ odometerUnreadable: true, fuelLevelUnreadable: true })
    expect(created[0]).not.toHaveProperty('odometer')
    // The "order created" toast sits over the footer; it stays while the pointer rests on it.
    await page.mouse.move(0, 0)
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByRole('checkbox', { name: DE_WORKSHOP.orderIntake.unreadableOdometer })).toBeChecked()
    await page.getByTestId('check-in-next').click()
    await page.getByTestId('check-in-next').click()
    await expect(page.getByTestId('check-in-step-review').getByText(DE_WORKSHOP.checkIn.fields.unreadable, { exact: true })).toHaveCount(2)

    await page.getByTestId('check-in-signed-by-name').fill('Max Muster')
    await page.getByRole('checkbox', { name: DE_WORKSHOP.checkIn.review.signatureAcknowledgementAria }).check()
    const canvas = page.getByTestId('check-in-signature-canvas')
    await canvas.scrollIntoViewIfNeeded()
    const box = (await canvas.boundingBox())!
    await page.mouse.move(box.x + 20, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 20, box.y + box.height / 3, { steps: 12 })
    await page.mouse.up()
    await page.getByTestId('check-in-step-review').scrollIntoViewIfNeeded()
    await testInfo.attach('aut-3912-check-in-not-readable-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    await page.getByTestId('check-in-complete').click()

    await expect.poll(() => completed).toBe(true)
    expect(errors).toEqual([])
  })
})
