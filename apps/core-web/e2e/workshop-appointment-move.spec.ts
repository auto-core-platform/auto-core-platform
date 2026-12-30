import { expect, test, type Page } from './fixtures/test'
import type { PlannerBooking } from '../src/api/workshop'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { mockRescheduleNoticeStatus } from './helpers/reschedule-notice-status'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { heightOf } from './utils/height-of'
import { expectReasonUnderButton } from './utils/reason-under-button'
import { createMockBay, createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { openMoreDetails } from './utils/workshop-order-page'
import { mockJson, mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'

const P = DE_WORKSHOP.planner
const M = deWorkshop.moveAppointment
const ORDER_ID = 'move-4118'
const BAY = createMockBay({ id: 'bay-move-001', name: 'Move Bay 01', isActive: true, sortOrder: 1 })
const OTHER_BAY = createMockBay({ id: 'bay-move-002', name: 'Move Bay 02', isActive: true, sortOrder: 2 })
const ORDER_PATH = `/api/workshop/orders/${ORDER_ID}`
const NOTICE_PATH = `${ORDER_PATH}/reschedule-notice`
// The clock is fixed to NOW, so the literal dates never age.
const NOW = '2026-12-20T09:00:00.000Z'
const BOOKED_DAY = '2027-01-12'
const START = '2027-01-12T07:00:00.000Z'
const END = '2027-01-12T08:30:00.000Z'
const TARGET_START = '2027-02-02T07:00:00.000Z'
const TARGET_END = '2027-02-02T08:30:00.000Z'
const OPENINGS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: '17:00' }))

function booking(overrides: Partial<PlannerBooking> = {}): PlannerBooking {
  return {
    orderId: ORDER_ID,
    orderNumber: 'WO-2026-4118',
    bayId: BAY.id,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    scheduledStartAt: START,
    scheduledEndAt: END,
    mechanicId: 'mech-1',
    mechanicName: 'Florian',
    customer: { id: 'cust-1', displayName: 'Susi Sorglos' },
    vehicle: { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-4118A' },
    ...overrides,
  } as PlannerBooking
}

const order = () => ({
  ...createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-4118',
    status: 'SCHEDULED',
    customer: createMockCustomer({ id: 'cust-1', first_name: 'Susi', last_name: 'Sorglos' }),
  }),
  bayId: BAY.id,
  bay_id: BAY.id,
  scheduledStartAt: START,
  scheduledEndAt: END,
  scheduled_start_at: START,
  scheduled_end_at: END,
})

type Setup = {
  targetBookings?: PlannerBooking[]
  employeesAway?: unknown[]
  patchStatus?: number
  plannerStatus?: number
  onlineRequests?: unknown[]
  /** Code of the refused PATCH; defaults to the occupied bay. */
  patchCode?: string
  /** The booked bay is deactivated: it is listed only for the booked week. */
  bookedBayRetired?: boolean
}

/** Mocks planner, order and notice endpoints; returns what was sent and the unexpected browser errors. */
async function mockApi(page: Page, setup: Setup = {}) {
  await mockRescheduleNoticeStatus(page, ORDER_ID)
  const sent: { patch: Record<string, unknown> | null; notice: unknown } = { patch: null, notice: null }
  const errors: string[] = []
  const expectedFailure = (status: number) => status === setup.patchStatus || status === setup.plannerStatus
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('response', (response) => {
    const { pathname } = new URL(response.url())
    if (response.status() >= 400 && pathname.startsWith('/api/workshop') && !expectedFailure(response.status())) {
      errors.push(`${response.status()} ${pathname}`)
    }
  })
  await page.clock.setFixedTime(new Date(NOW))
  // Everything the order page reads besides the appointment. Registered first, so the mocks below win.
  await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-4118')
  await mockJson(page, `${ORDER_PATH}/warranty-claims`, { data: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill({
      json: { timezone: 'Europe/Vienna', slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: OPENINGS },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => {
    const from = new URL(route.request().url()).searchParams.get('from') ?? ''
    const bookedWeek = from.startsWith('2027-01-1') || from.startsWith('2027-01-0')
    // Only the check of another day may fail: the planner page itself must still load.
    if (!bookedWeek && setup.plannerStatus) return route.fulfill({ status: setup.plannerStatus, json: {} })
    return route.fulfill({
      json: {
        timezone: 'Europe/Vienna',
        slotMinutes: 60,
        range: { from: START, to: END },
        bays: setup.bookedBayRetired ? [...(bookedWeek ? [{ ...BAY, isActive: false }] : []), OTHER_BAY] : [BAY, OTHER_BAY],
        openings: OPENINGS,
        holidays: [],
        employeesAway: setup.employeesAway ?? [],
        onlineRequests: bookedWeek ? [] : (setup.onlineRequests ?? []),
        bookings: bookedWeek ? [booking()] : (setup.targetBookings ?? []),
      },
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({
      json: { mechanics: [{ id: 'mech-1', name: 'Florian', role: 'MECHANIC', isActive: true }], bays: [BAY, OTHER_BAY] },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), async (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill({ json: order() })
    sent.patch = route.request().postDataJSON() as Record<string, unknown>
    if (setup.patchStatus) {
      return route.fulfill({
        status: setup.patchStatus,
        json: { code: setup.patchCode ?? 'WORKSHOP_BAY_OCCUPIED', orderNumber: 'WO-2027-0007', startAt: TARGET_START, endAt: TARGET_END, message: 'occupied' },
      })
    }
    return route.fulfill({ json: order() })
  })
  await page.route(AutoCorePage.apiRouteMatcher(NOTICE_PATH), async (route) => {
    sent.notice = route.request().postDataJSON()
    await route.fulfill({ status: 204 })
  })
  return { sent, errors }
}

async function openPlannerDialog(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('workshop-planner-view', 'day')
    window.localStorage.setItem('acp:sidebar-collapsed', 'true')
  })
  await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${BOOKED_DAY}`)
  await page.getByTestId(`planner-booking-menu-${ORDER_ID}`).click()
  await page.getByTestId(`planner-move-appointment-${ORDER_ID}`).click()
  await expect(page.getByTestId('move-appointment-dialog')).toBeVisible()
}

async function openOrderPage(page: Page, query = '') {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}${query}`)
}

async function fillDate(page: Page, value: string) {
  await page.getByTestId('move-date').fill(value)
}

/** The board the morning after the booked day; the card leaves once the appointment was moved. */
async function openBoardNextMorning(page: Page, sent: { patch: unknown }) {
  await page.clock.setFixedTime(new Date('2027-01-13T07:00:00.000Z'))
  for (const path of ['/api/me/sites', '/api/saved-views']) await mockJson(page, path, [])
  const card = {
    id: ORDER_ID,
    orderNumber: 'WO-2026-4118',
    status: 'SCHEDULED',
    customer: { id: 'cust-1', type: 'PRIVATE', firstName: 'Susi', lastName: 'Sorglos', companyName: null },
    vehicle: { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-4118A' },
    mechanicId: 'mech-1',
    bayId: BAY.id,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    scheduledStartAt: START,
    scheduledEndAt: END,
    createdAt: NOW,
    updatedAt: NOW,
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
    route.fulfill({ json: { data: sent.patch ? [] : [card], completed: [] } }),
  )
  await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
}

test.describe('AUT-3766: a customer who did not come, resolved from the board', () => {
  test('WHEN yesterday\'s appointment was missed THEN the card says so and gets a new date on the board', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { sent, errors } = await mockApi(page)
    await openBoardNextMorning(page, sent)

    const card = page.getByTestId(`workshop-order-card-${ORDER_ID}`)
    await expect(card.getByTestId('order-schedule-delay')).toHaveText(deWorkshop.orderCard.noShow)
    await expect(card).not.toContainText('Überfällig')
    const menu = card.getByTestId(`order-no-show-menu-${ORDER_ID}`)
    await expect.poll(heightOf(menu)).toBeGreaterThanOrEqual(44)
    await menu.click()
    await expect(page.getByTestId('order-no-show-arrived')).toHaveText(deWorkshop.noShow.arrived)
    await expect(page.getByTestId('order-no-show-cancel')).toHaveText(deWorkshop.noShow.cancel)
    await testInfo.attach('board-no-show-menu-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByTestId('order-no-show-move').click()

    await fillDate(page, '02.02.2027')
    await page.getByTestId('move-save').click()
    await page.getByTestId('planner-reschedule-notice-PHONE').click()
      await page.getByTestId('planner-reschedule-notice-reached').click()

    await expect(card).toHaveCount(0)
    expect(sent.patch).toMatchObject({ bayId: BAY.id, scheduledStartAt: TARGET_START, scheduledEndAt: TARGET_END })
    expect(errors).toEqual([])
    await testInfo.attach('board-no-show-moved-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-4118: move an appointment to any day', () => {
  for (const width of [375, 1280]) {
    test(`WHEN an appointment is moved three weeks later from the planner at ${width}px THEN it is saved and the customer notice follows`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { sent, errors } = await mockApi(page)
      await openPlannerDialog(page)
      await expect(page.getByTestId('move-date')).toHaveValue('12.01.2027')
      await expect(page.locator('#move-time')).toHaveValue('08:00')
      await expect(page.getByTestId('move-bay')).toContainText(BAY.name)
      await expect(page.getByTestId('move-mechanic')).toContainText('Florian')

      await fillDate(page, '02.02.2027')
      const save = page.getByTestId('move-save')
      await expect(save).toBeEnabled()
      await expect.poll(heightOf(save)).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`aut-4118-planner-move-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await save.click()

      await expect(page.getByTestId('planner-reschedule-notice-dialog')).toContainText('Susi Sorglos')
      expect(sent.patch).toMatchObject({ bayId: BAY.id, scheduledStartAt: TARGET_START, scheduledEndAt: TARGET_END })
      expect(sent.patch).not.toHaveProperty('mechanicId')
      await testInfo.attach(`aut-4118-planner-moved-notice-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByTestId('planner-reschedule-notice-PHONE').click()
      await page.getByTestId('planner-reschedule-notice-reached').click()
      await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeHidden()
      expect(sent.notice).toEqual({ decision: 'PHONE' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN the order page moves the appointment to 02.02.2027 THEN the date is accepted and the customer notice follows', async ({ page }, testInfo) => {
    const { sent, errors } = await mockApi(page)
    await openOrderPage(page)
    await openMoreDetails(page)
    await page.getByTestId('order-move-trigger').click()
    await fillDate(page, '02.02.2027')
    await expect(page.getByTestId('move-save')).toBeEnabled()
    await testInfo.attach('aut-4118-order-move-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByTestId('move-save').click()

    await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeVisible()
    expect(sent.patch).toMatchObject({ scheduledStartAt: TARGET_START, scheduledEndAt: TARGET_END })
    await testInfo.attach('aut-4118-order-moved-notice-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the target bay is taken THEN the move is blocked and nothing is sent', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const other = booking({ orderId: 'other', orderNumber: 'WO-2027-0007', scheduledStartAt: TARGET_START, scheduledEndAt: TARGET_END, mechanicId: null })
    const { sent, errors } = await mockApi(page, { targetBookings: [other] })
    await openPlannerDialog(page)
    await fillDate(page, '02.02.2027')

    const dialog = page.getByTestId('move-appointment-dialog')
    await expectReasonUnderButton(page.getByTestId('move-save'), dialog.getByTestId('disabled-reason'), M.reason.bayOccupied.replace('{{orderNumber}}', 'WO-2027-0007'))
    expect(sent.patch).toBeNull()
    expect(errors).toEqual([])
    await testInfo.attach('aut-4118-bay-occupied-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN an online request holds the target bay THEN the move is blocked and nothing is sent', async ({ page }, testInfo) => {
    const hold = { requestId: 'req-1', bayId: BAY.id, customerName: 'Max Muster', start: TARGET_START, end: TARGET_END }
    const { sent, errors } = await mockApi(page, { onlineRequests: [hold] })
    await openPlannerDialog(page)
    await fillDate(page, '02.02.2027')

    await expect(page.getByTestId('move-appointment-dialog').getByTestId('disabled-reason')).toHaveText(M.reason.bayHeld)
    await expect(page.getByTestId('move-save')).toBeDisabled()
    expect(sent.patch).toBeNull()
    expect(errors).toEqual([])
    await testInfo.attach('aut-4118-bay-held-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the booked bay is deactivated THEN an active bay must be chosen before moving', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { sent, errors } = await mockApi(page, { bookedBayRetired: true })
    await openPlannerDialog(page)
    await fillDate(page, '02.02.2027')

    const reason = page.getByTestId('move-appointment-dialog').getByTestId('disabled-reason')
    await expect(reason).toHaveText(M.reason.selectBay)
    await expect(page.getByTestId('move-bay')).toContainText(M.inactiveBay.replace('{{name}}', BAY.name))
    await expect(page.getByTestId('move-save')).toBeDisabled()
    await testInfo.attach('aut-4118-bay-deactivated-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('move-bay').click()
    await expect(page.getByRole('option', { name: M.inactiveBay.replace('{{name}}', BAY.name) })).toHaveAttribute('aria-disabled', 'true')
    await page.getByRole('option', { name: OTHER_BAY.name }).click()
    await page.getByTestId('move-save').click()

    await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeVisible()
    expect(sent.patch).toMatchObject({ bayId: OTHER_BAY.id, scheduledStartAt: TARGET_START })
    expect(errors).toEqual([])
  })

  test('WHEN the server refuses because of an online hold THEN the dialog names that reason', async ({ page }, testInfo) => {
    const { errors } = await mockApi(page, { patchStatus: 409, patchCode: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS' })
    await openPlannerDialog(page)
    await fillDate(page, '02.02.2027')
    await page.getByTestId('move-save').click()

    await expect(page.getByTestId('move-error')).toContainText(deErrors.codes.WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS)
    expect(errors).toEqual([])
    await testInfo.attach('aut-4118-server-refused-hold-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the workshop is closed on the target day THEN the move is blocked', async ({ page }, testInfo) => {
    const { sent, errors } = await mockApi(page)
    await openPlannerDialog(page)
    await fillDate(page, '06.02.2027')

    await expect(page.getByTestId('move-appointment-dialog').getByTestId('disabled-reason')).toHaveText(M.reason.closed)
    await expect(page.getByTestId('move-save')).toBeDisabled()
    expect(sent.patch).toBeNull()
    expect(errors).toEqual([])
    await testInfo.attach('aut-4118-closed-day-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the mechanic is absent and the time is outside opening hours THEN both are named and moving anyway saves', async ({ page }, testInfo) => {
    const away = [{ employeeId: 'mech-1', name: 'Florian', startOn: '2027-02-02', endOn: '2027-02-02', leaveId: 'l1' }]
    const { sent, errors } = await mockApi(page, { employeesAway: away })
    await openPlannerDialog(page)
    await fillDate(page, '02.02.2027')
    await page.locator('#move-time').fill('18:00')

    const warnings = page.getByTestId('move-warnings')
    await expect(warnings).toContainText(M.warning.mechanicAway)
    await expect(warnings).toContainText('07:30–17:00')
    await expect(page.getByTestId('move-save')).toHaveText(M.saveAnyway)
    await testInfo.attach('aut-4118-warnings-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByTestId('move-save').click()

    await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeVisible()
    expect(sent.patch).toMatchObject({ scheduledStartAt: '2027-02-02T17:00:00.000Z' })
    expect(errors).toEqual([])
  })

  test('WHEN the quarter hour for bringing the car is full THEN the next free one is proposed', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { errors } = await mockApi(page, { patchStatus: 409 })
    const patches: unknown[] = []
    // AUT-4622: full on the first try, saved once the adviser took the proposed time.
    await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), (route) => {
      if (route.request().method() !== 'PATCH') return route.fulfill({ json: order() })
      patches.push(route.request().postDataJSON())
      if (patches.length > 1) return route.fulfill({ json: order() })
      return route.fulfill({
        status: 409,
        json: { code: 'WORKSHOP_BRING_SLOT_FULL', bringAt: '2027-02-02T06:30:00.000Z', nextBringAt: '2027-02-02T06:45:00.000Z', limit: '2' },
      })
    })
    await openPlannerDialog(page)
    await fillDate(page, '02.02.2027')
    await page.getByTestId('move-save').click()

    const question = page.getByTestId('bring-question-dialog')
    const next = question.getByRole('button', { name: '07:45' })
    await expect(next).toBeVisible()
    await expect.poll(heightOf(next)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut-4622-bring-quarter-full-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await next.click()

    await expect(question).toBeHidden()
    await expect.poll(() => patches.length).toBe(2)
    expect(patches[1]).toMatchObject({ bringAt: '2027-02-02T06:45:00.000Z' })
    expect(errors).toEqual([])
  })

  test('WHEN the server refuses the move THEN the dialog stays open with the reason', async ({ page }, testInfo) => {
    const { errors } = await mockApi(page, { patchStatus: 409 })
    await openPlannerDialog(page)
    await fillDate(page, '02.02.2027')
    await page.getByTestId('move-save').click()

    await expect(page.getByTestId('move-error')).toContainText('WO-2027-0007')
    await expect(page.getByTestId('planner-reschedule-notice-dialog')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-4118-server-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the target day cannot be loaded THEN the move waits and offers to check again', async ({ page }, testInfo) => {
    const { sent } = await mockApi(page, { plannerStatus: 500 })
    await openPlannerDialog(page)
    await fillDate(page, '02.02.2027')

    await expect(page.getByTestId('move-appointment-dialog').getByTestId('disabled-reason')).toHaveText(M.reason.loadFailed, { timeout: 20_000 })
    await expect(page.getByRole('button', { name: M.retry })).toBeVisible()
    expect(sent.patch).toBeNull()
    await testInfo.attach('aut-4118-load-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN nothing changed THEN the move button says why', async ({ page }, testInfo) => {
    const { errors } = await mockApi(page)
    await openOrderPage(page, '?action=workOrder.reschedule.move')

    await expect(page.getByTestId('move-appointment-dialog').getByTestId('disabled-reason')).toHaveText(M.reason.unchanged)
    await expect(page.getByTestId('move-save')).toBeDisabled()
    expect(errors).toEqual([])
    await testInfo.attach('aut-4118-unchanged-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the language is English THEN the dialog is labelled in English', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { errors } = await mockApi(page)
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await openOrderPage(page, '?action=workOrder.reschedule.move')

    const dialog = page.getByTestId('move-appointment-dialog')
    await expect(dialog).toContainText(enWorkshop.moveAppointment.title)
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(enWorkshop.moveAppointment.reason.unchanged)
    expect(errors).toEqual([])
    await testInfo.attach('aut-4118-dialog-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN ACCOUNTING opens the order THEN there is no "Termin verschieben"', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
    const { errors } = await mockApi(page)
    await openOrderPage(page)

    const details = await openMoreDetails(page)
    await expect(details.getByText(deWorkshop.orderHeader.promisedTime)).toBeVisible()
    await expect(page.getByTestId('order-move-trigger')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-4118-accounting-no-move-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
