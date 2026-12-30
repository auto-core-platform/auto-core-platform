import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

const DAY = 24 * 60 * 60 * 1000
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString()

const booking = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  siteId: 'site-1',
  loanerVehicleId: 'loaner-1',
  workshopOrderId: null,
  customerId: 'cust-1',
  plannedFrom: at(-3),
  plannedTo: at(1),
  status: 'RETURNED',
  returnedAt: at(-1),
  customer: { id: 'cust-1', firstName: 'Erika', lastName: 'Muster', companyName: null },
  loanerVehicle: { id: 'loaner-1', displayName: 'Polo Ersatz', vehicle: { make: 'VW', model: 'Polo', plate: 'W-ERS1' } },
  ...over,
})

const fleet = [
  {
    id: 'loaner-1',
    siteId: 'site-1',
    vehicleId: 'veh-loaner-1',
    displayName: 'Polo Ersatz',
    status: 'ON_LOAN',
    dailyRateCents: 3900,
    insuranceNote: null,
    active: true,
    prepareAfterReturn: false,
    createdAt: at(-30),
    updatedAt: at(-1),
    vehicle: { id: 'veh-loaner-1', make: 'VW', model: 'Polo', year: 2022, plate: 'W-ERS1', vin: null },
  },
]

const order = createMockWorkshopOrder({ id: 'order-1', order_number: 'WO-7001', status: 'IN_PROGRESS' })

type Options = {
  fees?: Array<{ booking: unknown; amountCents: number; costBearer: string }>
  feesStatus?: number
  bookings?: unknown[]
  orders?: unknown[]
}

async function openLoanerPage(page: Page, options: Options = {}) {
  const state = { fees: options.fees ?? [], sent: [] as Array<{ url: string; body: unknown }> }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const get = (path: string, body: unknown, status = 200) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body, status)))
  await mockScopeContextHandshake(page)
  await get('/api/me/sites', [])
  await get('/api/saved-views', { data: [] })
  await get('/api/workshop/loaner-vehicles', { data: fleet })
  await get('/api/workshop/loaner-vehicles/loaner-1/last-odometer', { odometer: null, recordedAt: null })
  await get('/api/workshop/loaner-vehicles/loaner-1/damages', { data: [] })
  await get('/api/workshop/loaner-bookings/booking-2/damages', { data: [] })
  await get('/api/workshop/loaner-bookings/overdue', { data: [] })
  await get('/api/workshop/loaner-bookings/not-picked-up', { data: [] })
  await get('/api/workshop/orders', createMockListResponse(options.orders ?? [order]))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-fees'), (route) =>
    route.fulfill(options.feesStatus ? json({ message: 'x' }, options.feesStatus) : json({ data: state.fees })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), (route) =>
    route.fulfill(json({ data: options.bookings ?? [] })),
  )
  for (const action of ['invoice', 'waive']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-fees/booking-1/${action}`), (route) => {
      state.sent.push({ url: action, body: route.request().postDataJSON() })
      state.fees = []
      return route.fulfill(json(action === 'invoice' ? { invoiceId: 'inv-1' } : { id: 'booking-1' }, 201))
    })
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-2/return-cost-preview'), (route) =>
    route.fulfill(
      json({
        dailyRateCents: 3900,
        plannedDays: 2,
        actualDays: 2,
        lateDays: 0,
        suggestedCents: 7800,
        fuelOut: 80,
        workshopOrderId: null,
        customerId: 'cust-1',
        orderInvoiced: false,
        splitInvoicingEnabled: false,
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-2/return'), (route) => {
    state.sent.push({ url: 'return', body: route.request().postDataJSON() })
    return route.fulfill(json({ id: 'booking-2', status: 'RETURNED', feeOutcome: 'NO_ORDER' }, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-fees/booking-2/invoice'), (route) => {
    state.sent.push({ url: 'invoice', body: null })
    return route.fulfill(json({ invoiceId: 'inv-2' }, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-2'), (route) => {
    state.sent.push({ url: 'patch', body: route.request().postDataJSON() })
    return route.fulfill(json(booking('booking-2', { status: 'HANDED_OVER', workshopOrderId: 'order-1' })))
  })
  await page.goto(options.bookings ? '/workshop/loaner-vehicles?vehicle=loaner-1' : '/workshop/loaner-vehicles')
  await expect(page.getByText('Polo Ersatz').first()).toBeVisible()
  return state
}

const openFee = { booking: booking('booking-1'), amountCents: 7800, costBearer: 'CUSTOMER', customerBillable: true }
const handedOver = booking('booking-2', { status: 'HANDED_OVER', returnedAt: null })

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

/** The toast slides in; a capture before it is opaque shows nothing. */
async function expectToast(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('opacity', '1')
}

test.describe('Loaner cost that is on no order (AUT-3985)', () => {
  for (const width of [375, 1280]) {
    test(`WHEN a cost is open THEN one click creates the invoice draft (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height: 800 })
      const state = await openLoanerPage(page, { fees: [openFee] })

      const card = page.getByTestId('loaner-open-fees')
      await expect(card).toContainText('Noch zu verrechnen')
      await expect(card).toContainText(/€\s*78,00/)
      expect(await pageOverflow(page)).toBe(0)
      if (width === 375) expect(await controlsShorterThan44(card)).toEqual([])
      await card.getByRole('button', { name: 'Rechnung anlegen' }).evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await shot(page, testInfo, `loaner-open-fees-list-de-${width}`)

      await card.getByRole('button', { name: 'Rechnung anlegen' }).click()
      await expectToast(page, 'Rechnungsentwurf angelegt')
      await expect(card).toHaveCount(0)
      expect(state.sent.map((entry) => entry.url)).toEqual(['invoice'])
      expect(errors).toEqual([])
      await shot(page, testInfo, `loaner-open-fees-invoiced-de-${width}`)
    })
  }

  test('WHEN a cost is waived THEN a reason is required', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    const state = await openLoanerPage(page, { fees: [openFee] })

    await page.getByTestId('loaner-open-fees').getByRole('button', { name: 'Erlassen' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: 'Erlassen' })).toBeDisabled()
    await expect(dialog.getByText('Grund angeben')).toBeVisible()
    await shot(page, testInfo, 'loaner-open-fees-waive-reason-missing-de-375')

    await dialog.getByLabel('Grund *').fill('Stammkunde')
    await dialog.getByRole('button', { name: 'Erlassen' }).click()
    await expectToast(page, 'Leihkosten erlassen')
    await expect(page.getByTestId('loaner-open-fees')).toHaveCount(0)
    expect(state.sent).toEqual([{ url: 'waive', body: { reason: 'Stammkunde' } }])
    expect(errors).toEqual([])
    await shot(page, testInfo, 'loaner-open-fees-waived-de-375')
  })

  test('WHEN nothing is open THEN no list is shown', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openLoanerPage(page)
    await expect(page.getByTestId('loaner-open-fees')).toHaveCount(0)
    expect(errors).toEqual([])
    await shot(page, testInfo, 'loaner-open-fees-empty-de-1280')
  })

  test('WHEN the list cannot be loaded THEN the page says so', async ({ page }, testInfo) => {
    await openLoanerPage(page, { feesStatus: 500 })
    const message = page.getByText('„Noch zu verrechnen“ nicht geladen')
    await expect(message).toBeVisible({ timeout: 15_000 })
    await message.scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'loaner-open-fees-load-failed-de-1280')
  })

  test('WHEN a return has no order THEN it offers to link one or create an invoice', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    const state = await openLoanerPage(page, { bookings: [handedOver] })

    await page.getByRole('button', { name: 'Rückgabe', exact: true }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Kilometerstand').fill('15100')
    await dialog.getByRole('radio', { name: '¼' }).click()
    await expect(dialog.getByLabel('Auftrag verknüpfen')).toBeVisible()
    const ownInvoice = dialog.getByLabel('Eigene Rechnung anlegen')
    await ownInvoice.check()
    await ownInvoice.scrollIntoViewIfNeeded()
    await expect(dialog.getByText('Kein Auftrag: Betrag kommt auf „Noch zu verrechnen“.')).toHaveCount(0)
    await shot(page, testInfo, 'loaner-return-no-order-options-de-375')

    await dialog.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expectToast(page, 'Rechnungsentwurf angelegt')
    expect(state.sent.map((entry) => entry.url)).toEqual(['return', 'invoice'])
    expect(errors).toEqual([])
    await shot(page, testInfo, 'loaner-return-own-invoice-de-375')
  })

  test('WHEN a completed order is chosen at the return THEN the cost goes there', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    const completed = createMockWorkshopOrder({ id: 'order-2', order_number: 'WO-7002', status: 'COMPLETED' })
    const state = await openLoanerPage(page, { bookings: [handedOver], orders: [completed] })
    const orderRequest = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/api/workshop/orders'))

    await page.getByRole('button', { name: 'Rückgabe', exact: true }).first().click()
    const dialog = page.getByRole('dialog')
    const query = new URL((await orderRequest).url()).searchParams
    expect(query.get('statuses')).toBe('SCHEDULED,INTAKE,IN_PROGRESS,COMPLETED')
    await dialog.getByLabel('Kilometerstand').fill('15100')
    await dialog.getByRole('radio', { name: '¼' }).click()
    const noOrderHint = dialog.getByText('Kein Auftrag: Betrag kommt auf „Noch zu verrechnen“.')
    await expect(noOrderHint).toBeVisible()
    await dialog.getByLabel('Auftrag verknüpfen').click()
    await page.getByRole('option', { name: 'WO-7002' }).click()
    await expect(noOrderHint).toHaveCount(0)
    await dialog.getByLabel('Auftrag verknüpfen').scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'loaner-return-completed-order-chosen-de-375')

    await dialog.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expectToast(page, 'Rückgabe protokolliert')
    expect(state.sent).toEqual([{ url: 'return', body: expect.objectContaining({ workshopOrderId: 'order-2' }) }])
    expect(errors).toEqual([])
  })

  test('WHEN a car is out THEN an order can be linked afterwards', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    const state = await openLoanerPage(page, { bookings: [handedOver] })

    await page.getByRole('button', { name: 'Auftrag verknüpfen' }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Anderen Auftrag wählen')).toBeVisible()
    await dialog.getByLabel('Auftrag verknüpfen').click()
    await page.getByRole('option', { name: /WO-7001/ }).click()
    await shot(page, testInfo, 'loaner-link-order-dialog-de-375')

    await dialog.getByRole('button', { name: 'Speichern' }).click()
    await expectToast(page, 'Auftrag verknüpft')
    expect(state.sent).toEqual([{ url: 'patch', body: { workshopOrderId: 'order-1' } }])
    expect(errors).toEqual([])
    await shot(page, testInfo, 'loaner-link-order-saved-de-375')
  })
})
