import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import DE_WORKSHOP from '../../../locales/de/workshop.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { expectReasonUnderButton } from './utils/reason-under-button'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { openOrderMenu } from './utils/workshop-order-page'

const ORDER_ID = 'order-aut2015'
const BOOKING_ID = 'booking-aut2015'
const CUSTOMER_ID = 'cust-aut2015'
const DAY_MS = 24 * 60 * 60 * 1000

// Appointment tomorrow 08:00 to 17:00 (relative to now, so the test is stable across days).
const tomorrow = new Date(Date.now() + DAY_MS)
tomorrow.setUTCHours(8, 0, 0, 0)
const SCHEDULE_START = tomorrow.toISOString()
const SCHEDULE_END = new Date(tomorrow.getTime() + 9 * 60 * 60 * 1000).toISOString()

const fleetVehicle = (id: string, displayName: string) => ({
  id,
  siteId: 'site-1',
  vehicleId: `veh-${id}`,
  displayName,
  status: 'AVAILABLE',
  dailyRateCents: null,
  insuranceNote: null,
  active: true,
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
})

const polo = fleetVehicle('loaner-polo', 'Polo Ersatz')
const golf = fleetVehicle('loaner-golf', 'Golf Ersatz')

const bookedSummary = {
  id: BOOKING_ID,
  status: 'RESERVED',
  plannedFrom: SCHEDULE_START,
  plannedTo: SCHEDULE_END,
  loanerVehicleId: polo.id,
  displayName: polo.displayName,
  vehicleMake: 'VW',
  vehicleModel: 'Polo',
  vehiclePlate: 'W-ERS1UA',
}

function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`http ${response.status()}: ${response.url()}`)
  })
  return errors
}

type Options = {
  loaner?: Record<string, unknown> | null
  free?: Array<ReturnType<typeof fleetVehicle>>
  createStatus?: number
  status?: string
  pickupPromisedAt?: string
}

async function openOrder(page: Page, options: Options = {}) {
  const state = {
    loaner: options.loaner ?? null,
    createBody: null as Record<string, unknown> | null,
    pickup: options.pickupPromisedAt ?? null,
    extendBody: null as Record<string, unknown> | null,
  }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const free = options.free ?? [polo, golf]
  const emptyPaths = [
    '/api/saved-views',
    '/api/finance/settings',
    '/api/settings/catalog-providers',
    '/api/workshop-orders/inspection-device-sources',
    `/api/workshop-orders/${ORDER_ID}/measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`,
    '/api/vehicles/veh-123/inspection-records',
    '/api/vehicles/veh-123/notices',
  ]
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(json({ mechanics: [], bays: [], resources: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  for (const path of emptyPaths) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json({ data: [] })))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) =>
    route.fulfill(json(createMockWorkshopOrder().vehicle)),
  )
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => {
    if (route.request().method() === 'PATCH') {
      state.pickup = (route.request().postDataJSON() as { pickupPromisedAt: string }).pickupPromisedAt
    }
    return route.fulfill(
      json({
        ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0004', status: options.status ?? 'IN_PROGRESS' }),
        customer_id: CUSTOMER_ID,
        scheduledStartAt: SCHEDULE_START,
        scheduledEndAt: SCHEDULE_END,
        loanerBooking: state.loaner,
        pickup_promised_at: state.pickup,
      }),
    )
  })
  for (const sub of ['estimates', 'mechanic-findings', 'communications', 'warranty-claims']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/${sub}`), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill(json(null)))
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/availability'), (route) => {
    const freeIds = new Set(free.map((vehicle) => vehicle.id))
    return route.fulfill(
      json({
        data: [polo, golf].map((vehicle) => ({ vehicle, available: freeIds.has(vehicle.id) })),
        from: SCHEDULE_START,
        to: SCHEDULE_END,
      }),
    )
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-vehicles/${polo.id}/last-odometer`), (route) =>
    route.fulfill(json({ odometer: null, recordedAt: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/return-cost-preview`), (route) =>
    route.fulfill(
      json({
        dailyRateCents: null,
        plannedDays: 1,
        actualDays: 1,
        lateDays: 0,
        suggestedCents: 0,
        fuelOut: 80,
        workshopOrderId: ORDER_ID,
        orderInvoiced: false,
        splitInvoicingEnabled: false,
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), (route) => {
    if (route.request().method() !== 'POST') return route.fulfill(json({ data: [] }))
    state.createBody = route.request().postDataJSON() as Record<string, unknown>
    if (options.createStatus && options.createStatus >= 400) {
      return route.fulfill(json({ message: 'Wagen im Zeitraum nicht frei' }, options.createStatus))
    }
    state.loaner = bookedSummary
    return route.fulfill(json({ id: BOOKING_ID, status: 'RESERVED' }, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}`), (route) => {
    if (route.request().method() === 'PATCH') {
      state.extendBody = route.request().postDataJSON() as Record<string, unknown>
      state.loaner = { ...state.loaner, ...state.extendBody }
    }
    return route.fulfill(
      json({
        ...bookedSummary,
        workshopOrderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        customer: { id: CUSTOMER_ID, firstName: 'Stefan', lastName: 'Pichler', companyName: null },
      }),
    )
  })
  await page.goto(`/workshop/orders/${ORDER_ID}`)
  return state
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const loanerBookEntry = (menu: Locator) => menu.getByRole('menuitem', { name: DE_WORKSHOP.registryActions.orderLoanerBook, exact: true })

/** "Ersatzwagen buchen" stands in the "⋯" of the order header. */
async function chooseLoanerBook(page: Page) {
  await loanerBookEntry(await openOrderMenu(page)).click()
}

test.describe('Book a loaner from the work order (AUT-2015)', () => {
  // WHEN the advisor books a loaner on the open order THEN customer, order and period are preset and the header shows the booking.
  test('books a free loaner in three clicks with customer, order and period preset', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    const state = await openOrder(page)

    await chooseLoanerBook(page)
    const dialog = page.getByTestId('order-loaner-book-dialog')
    await expect(dialog.getByTestId('order-loaner-book-summary')).toContainText('WO-2026-0004')
    await expect(dialog.getByRole('button', { name: 'Polo Ersatz' })).toBeVisible()
    await attach(page, testInfo, 'order-loaner-book-dialog-de-1280')

    await dialog.getByRole('button', { name: 'Polo Ersatz' }).click()
    await dialog.getByRole('button', { name: DE_WORKSHOP.orderLoaner.book }).click()

    await expect(page.getByTestId('order-loaner-fact')).toContainText('W-ERS1UA')
    await expect(dialog).toBeHidden()
    expect(state.createBody).toMatchObject({
      loanerVehicleId: polo.id,
      customerId: CUSTOMER_ID,
      workshopOrderId: ORDER_ID,
      plannedFrom: SCHEDULE_START,
      plannedTo: SCHEDULE_END,
    })
    expect(errors).toEqual([])
    await attach(page, testInfo, 'order-loaner-booked-badge-de-1280')
  })

  // WHEN the advisor uses Cmd+K on the order THEN the same booking dialog opens.
  test('Cmd+K "book loaner" opens the booking dialog on the order', async ({ page }, testInfo) => {
    await openOrder(page)
    await expect(page.getByTestId('document-facts')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    const input = page.getByPlaceholder(deNav.globalSearch.placeholder)
    await input.fill(DE_WORKSHOP.registryActions.orderLoanerBook)
    const option = page.getByRole('option', { name: new RegExp(DE_WORKSHOP.registryActions.orderLoanerBook) })
    await expect(option.first()).toBeVisible()
    await option.first().click()
    await expect(page.getByTestId('order-loaner-book-dialog')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
    await attach(page, testInfo, 'order-loaner-cmdk-dialog-de-1280')
  })

  // AUT-2480: WHEN no car is chosen THEN "Buchen" is disabled and says why directly under the button; chosen: no reason.
  for (const width of [375, 1280]) {
    test(`disabled Buchen shows "${DE_WORKSHOP.orderLoaner.reason.select}" under the button at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      await openOrder(page)
      await chooseLoanerBook(page)
      const dialog = page.getByTestId('order-loaner-book-dialog')
      const book = dialog.getByRole('button', { name: DE_WORKSHOP.orderLoaner.book })
      await expectReasonUnderButton(book, dialog.getByTestId('disabled-reason'), DE_WORKSHOP.orderLoaner.reason.select)
      await attach(page, testInfo, `aut-2480-loaner-book-reason-de-${width}`)

      await dialog.getByRole('button', { name: 'Polo Ersatz' }).click()
      await expect(book).toBeEnabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
      await attach(page, testInfo, `aut-2480-loaner-book-enabled-de-${width}`)
    })
  }

  // WHEN the order is COMPLETED, INVOICED or CANCELLED THEN "Ersatzwagen buchen" is not offered.
  for (const status of ['COMPLETED', 'INVOICED', 'CANCELLED']) {
    for (const width of [375, 1280]) {
      test(`${status} order offers no loaner booking at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 800 })
        await openOrder(page, { status })
        await expect(page.getByRole('heading', { name: /WO-2026-0004/ }).first()).toBeVisible()
        await expect(loanerBookEntry(await openOrderMenu(page))).toHaveCount(0)
        await attach(page, testInfo, `order-loaner-book-hidden-${status.toLowerCase()}-de-${width}`)
      })
    }
  }

  // WHEN the order is SCHEDULED, INTAKE or IN_PROGRESS with a customer THEN booking is offered as before.
  for (const status of ['SCHEDULED', 'INTAKE', 'IN_PROGRESS']) {
    test(`${status} order offers loaner booking at 375px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 800 })
      await openOrder(page, { status })
      await expect(loanerBookEntry(await openOrderMenu(page))).toBeVisible()
      await attach(page, testInfo, `order-loaner-book-offered-${status.toLowerCase()}-de-375`)
    })
  }

  // Empty state: no free car in the period, booking stays disabled.
  test('shows an empty state and keeps booking disabled when no car is free', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openOrder(page, { free: [] })
    await chooseLoanerBook(page)
    const dialog = page.getByTestId('order-loaner-book-dialog')
    await expect(dialog.getByText(DE_WORKSHOP.orderLoaner.noneFree)).toBeVisible()
    await expect(dialog.getByRole('button', { name: DE_WORKSHOP.orderLoaner.book })).toBeDisabled()
    await attach(page, testInfo, 'order-loaner-none-free-de-375')
  })

  // Error state: the server refuses, the dialog stays and an error toast shows.
  test('a refused booking keeps the dialog open with an error', async ({ page }, testInfo) => {
    await openOrder(page, { createStatus: 409 })
    await chooseLoanerBook(page)
    const dialog = page.getByTestId('order-loaner-book-dialog')
    await dialog.getByRole('button', { name: 'Golf Ersatz' }).click()
    await dialog.getByRole('button', { name: DE_WORKSHOP.orderLoaner.book }).click()
    await expect(page.locator('[data-sonner-toast][data-type="error"]').first()).toBeVisible()
    await expect(dialog).toBeVisible()
    await attach(page, testInfo, 'order-loaner-book-refused-de-1280')
  })

  // WHEN the order has a reserved loaner THEN the hand-over runs from the order and no second booking is offered.
  test('a reserved loaner is handed over from the order', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openOrder(page, { loaner: bookedSummary })
    const actions = page.getByTestId('order-loaner-actions')
    await expect(loanerBookEntry(await openOrderMenu(page))).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    const handOver = actions.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerHandOver })
    expect((await handOver.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await attach(page, testInfo, 'order-loaner-reserved-actions-de-375')

    await handOver.click()
    await expect(page.getByRole('dialog')).toContainText(DE_WORKSHOP.loaner.handOverTitle)
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
    await attach(page, testInfo, 'order-loaner-handover-dialog-de-375')
  })

  // WHEN the reserved loaner is still in preparation THEN the order offers no hand-over and says why (AUT-2018).
  test('AUT-2018: a reserved loaner in preparation has no hand-over on the order (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openOrder(page, { loaner: { ...bookedSummary, loanerVehicleStatus: 'PREPARATION' } })
    const actions = page.getByTestId('order-loaner-actions')
    await expect(actions.getByTestId('loaner-handover-blocked')).toContainText('Aufbereitung läuft')
    await expect(actions.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerHandOver })).toHaveCount(0)
    await attach(page, testInfo, 'order-loaner-handover-blocked-preparation-de-375')
  })

  // WHEN the loaner is handed over THEN extension and return run from the order.
  test('a handed-over loaner is extended and returned from the order', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openOrder(page, { loaner: { ...bookedSummary, status: 'HANDED_OVER' } })
    const actions = page.getByTestId('order-loaner-actions')
    await expect(actions.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerReturn })).toBeVisible()
    await attach(page, testInfo, 'order-loaner-handed-over-actions-de-375')

    await actions.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerExtend }).click()
    await expect(page.getByRole('dialog')).toContainText(DE_WORKSHOP.loaner.extendDialog.title)
    await attach(page, testInfo, 'order-loaner-extend-dialog-de-375')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()

    await actions.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerReturn }).click()
    await expect(page.getByRole('dialog')).toContainText(DE_WORKSHOP.loaner.returnTitle)
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
    await attach(page, testInfo, 'order-loaner-return-dialog-de-375')
  })

  // AUT-4001: WHEN the promised pickup moves past the loaner THEN the order asks and one click extends the loaner.
  test('moving the promised pickup offers to extend the loaner to it (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const errors = collectBrowserErrors(page)
    const state = await openOrder(page, { loaner: bookedSummary, pickupPromisedAt: SCHEDULE_END })
    await expect(page.getByTestId('order-loaner-actions')).toBeVisible()
    await expect(page.getByTestId('order-loaner-pickup-notice')).toHaveCount(0)

    const laterDay = new Date(tomorrow.getTime() + 4 * DAY_MS).toISOString().slice(0, 10)
    await page.getByTestId('order-pickup-trigger').click()
    await page.getByLabel(DE_WORKSHOP.orderHeader.pickup.label, { exact: true }).fill(`${laterDay}T17:00`)
    await page.getByRole('button', { name: DE_WORKSHOP.orderHeader.pickup.save, exact: true }).click()

    const dialog = page.getByTestId('order-loaner-pickup-dialog')
    const extend = dialog.getByRole('button', { name: DE_WORKSHOP.loaner.extend, exact: true })
    await expect(extend).toBeEnabled()
    await expect(extend).toBeInViewport()
    await expect.poll(async () => Math.round((await extend.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await attach(page, testInfo, 'order-loaner-pickup-offer-de-375')

    await extend.click()
    await expect(dialog).toBeHidden()
    await expect(page.getByTestId('order-loaner-pickup-notice')).toHaveCount(0)
    expect(state.extendBody).toEqual({ plannedTo: state.pickup })
    expect(errors).toEqual([])
  })
})
