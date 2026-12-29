import { test, expect, type Page, type TestInfo } from '@playwright/test'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockListResponse, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { mockPlannerApi } from './utils/planner-mocks'
import { trackErrors, type ExpectedApiError } from './utils/track-errors'
import { mockJson, mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'
import { mockEmptyPayerProposal } from './utils/start-service-mocks'
import { openMoreDetails } from './utils/workshop-order-page'

/** AUT-3662: "Termin planen" on the Pickerl due list books a scheduled §57a order and returns to the list. */
const LIST = '/vehicles/pickerl-due?search=W-PL'
const PLAN = deVehicles.dueRowActions.plan
const OPEN_ORDER = deVehicles.pickerlDue.openOrder
// The planner refuses the past: "now" is frozen before the booked day.
const NOW = new Date('2026-12-09T09:00:00Z')

type OpenOrder = {
  id: string
  order_number: string
  site_id: string
  site_name: string
  is_active_site: boolean
  scheduled_start_at: string | null
}

const openOrder = (scheduledStartAt: string | null): OpenOrder => ({
  id: 'wo-9',
  order_number: 'WO-2026-0009',
  site_id: 'site-1',
  site_name: 'Wien',
  is_active_site: true,
  scheduled_start_at: scheduledStartAt,
})
const BOOKED_START = '2027-01-08T08:00:00.000Z'
const BOOKED_END = '2027-01-08T09:00:00.000Z'

const listRow = (index: number, openOrder: OpenOrder | null = null) => ({
  id: `v-plan-${index}`,
  make: 'VW',
  model: 'Golf',
  plate: `W-PL${String(index).padStart(2, '0')}`,
  customer: { first_name: 'Anna', last_name: 'Termin', type: 'PRIVATE' },
  pickerl_due: { status: 'OVERDUE', due_month: '2026-11', warnings: [] },
  phone_consent_allowed: true,
  open_pickerl_order: openOrder,
})

const planner = {
  timezone: 'Europe/Vienna',
  slotMinutes: 60,
  range: { from: '2026-12-09T05:00:00.000Z', to: '2026-12-10T05:00:00.000Z' },
  bays: [createMockBay({ id: 'bay-plan', name: 'Bühne 1' })],
  openings: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: '17:00' })),
  holidays: [],
  employeesAway: [],
  bookings: [],
}

async function setup(
  page: Page,
  options: { openOrder?: OpenOrder; createStatus?: number; createdAlready?: boolean; expected?: ExpectedApiError } = {},
) {
  const errors = trackErrors(page, options.expected)
  const state = { bookedVehicleId: '', createBodies: [] as Record<string, unknown>[], scheduleBodies: [] as Record<string, unknown>[] }
  // Enough rows that the planned one needs scrolling: "back to the same place" is visible then.
  const rows = () =>
    Array.from({ length: 12 }, (_, i) => {
      const index = i + 1
      const booked = state.bookedVehicleId === `v-plan-${index}`
        ? { ...openOrder(BOOKED_START), id: 'wo-new', order_number: 'WO-2026-0100' }
        : null
      const existing = options.openOrder && state.scheduleBodies.length > 0 ? { ...options.openOrder, scheduled_start_at: BOOKED_START } : options.openOrder
      return listRow(index, index === 10 ? (existing ?? booked) : booked)
    })

  await page.clock.setFixedTime(NOW)
  await mockPlannerApi(page, { planner, bays: planner.bays, mechanics: [], viewMode: 'day' })
  await mockJson(page, '/api/me/sites', [])
  await mockEmptyPayerProposal(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) => {
    const unknownCount = new URL(route.request().url()).searchParams.get('status') === 'UNKNOWN'
    const data = unknownCount ? [] : rows()
    return route.fulfill({ json: createMockListResponse(data, data.length) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/vehicles\/v-plan-\d+$/), (route) =>
    route.fulfill({
      json: {
        ...createMockVehicle({ id: 'v-plan-10', make: 'VW', model: 'Golf', plate: 'W-PL10' }),
        customer: { id: 'cust-plan', first_name: 'Anna', last_name: 'Termin', type: 'PRIVATE' },
      },
    }),
  )
  // AUT-3682: the create sheet asks for the vehicle's open notices.
  await mockJson(page, /\/api\/vehicles\/v-plan-\d+\/notices(\?.*)?$/, { data: [], open_count: 0 })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/vehicles\/v-plan-\d+\/pickerl-contacts$/), (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { data: [], open_follow_up_on: null } })
      : route.fulfill({ status: 201, json: { id: 'log-1', phone_consent_allowed: true } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    // The planner sheet looks up the vehicle's open orders (GET): there are none here.
    if (route.request().method() === 'GET') return route.fulfill({ json: createMockListResponse([], 0) })
    if (route.request().method() !== 'POST') return route.fallback()
    state.createBodies.push(route.request().postDataJSON() as Record<string, unknown>)
    if (options.createStatus) {
      return route.fulfill({ status: options.createStatus, json: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderNumber: 'WO-2026-0042' } })
    }
    // The API answers a repeated §57a request with the order that is already open.
    if (options.createdAlready) {
      return route.fulfill({ status: 201, json: { id: 'wo-9', order_number: 'WO-2026-0009', vehicle_id: 'v-plan-10', status: 'INTAKE' } })
    }
    state.bookedVehicleId = 'v-plan-10'
    const { scheduledStartAt } = route.request().postDataJSON() as { scheduledStartAt: string }
    return route.fulfill({
      status: 201,
      json: { id: 'wo-new', order_number: 'WO-2026-0100', vehicle_id: 'v-plan-10', status: 'SCHEDULED', scheduled_start_at: scheduledStartAt },
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-9'), (route) => {
    const method = route.request().method()
    if (method === 'PATCH') state.scheduleBodies.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({
      json: createMockWorkshopOrder({ id: 'wo-9', order_number: 'WO-2026-0009', status: 'INTAKE' }),
    })
  })
  return { errors, state }
}

async function openList(page: Page) {
  await new AutoCorePage(page, deVehicles.pickerlDue.title).navigate(LIST)
  await expect(page.getByText('W-PL10').filter({ visible: true }).first()).toBeVisible()
}

/** The actions of the row that is planned (table row on desktop, card on phones). */
const plannedRow = (page: Page) => page.locator('[data-pickerl-row="v-plan-10"]').filter({ visible: true })

/** Phone cards show one button only (AUT-3660), so there "Termin planen" is in the card's menu. */
async function planFromRow(page: Page, width: number, beforeClick: () => Promise<void>) {
  let plan = plannedRow(page).getByRole('link', { name: PLAN })
  if (width < 768) {
    await page.getByRole('listitem').filter({ hasText: 'W-PL10' }).getByRole('button', { name: /Aktionen für/ }).click()
    plan = page.getByRole('menuitem', { name: PLAN })
    await expect(plan).toBeVisible()
    expect((await plan.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  } else {
    await plan.scrollIntoViewIfNeeded()
  }
  await beforeClick()
  await plan.click()
}

async function expectPrefilledPlanner(page: Page) {
  await expect(page).toHaveURL(/\/workshop\/planner/)
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('W-PL10').first()).toBeVisible()
  await expect(sheet.getByText('Anna Termin').first()).toBeVisible()
  await expect(sheet.getByTestId('planner-pickerl-type')).toContainText(deWorkshop.planner.createSheet.pickerlType)
  await expect(sheet.getByLabel(deWorkshop.planner.createSheet.reportedIssue)).toHaveValue(deVehicles.pickerlDue.planReason)
  return sheet
}

async function book(page: Page, submit = deWorkshop.planner.createSheet.createButton) {
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('combobox').filter({ hasText: deWorkshop.planner.createSheet.selectBay }).click()
  await page.getByRole('option', { name: 'Bühne 1' }).click()
  await sheet.locator('#planner-start').fill('08.01.2027')
  await sheet.locator('#planner-start-time').fill('09:00')
  await sheet.locator('#planner-end').fill('08.01.2027')
  await sheet.locator('#planner-end-time').fill('10:00')
  await sheet.getByRole('button', { name: submit }).filter({ visible: true }).click()
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function recordAppointmentContact(page: Page) {
  await plannedRow(page).getByRole('button', { name: deVehicles.pickerlDue.recordContact }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: deVehicles.followUp.outcome }).click()
  await page.getByRole('option', { name: deVehicles.followUp.outcomes.APPOINTMENT_BOOKED }).click()
  await dialog.getByRole('button', { name: 'Speichern' }).click()
}

test.describe('Pickerl due: plan the §57a appointment (AUT-3662)', () => {
  for (const width of [375, 1280]) {
    test(`plan from the row, book and return to the same row at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { errors, state } = await setup(page)
      await openList(page)

      await planFromRow(page, width, () => attach(testInfo, `pickerl-due-plan-row-de-${width}`, page))

      await expectPrefilledPlanner(page)
      await attach(testInfo, `pickerl-plan-planner-prefilled-de-${width}`, page)
      await book(page)

      await expect(page).toHaveURL(new RegExp('/vehicles/pickerl-due\\?search=W-PL'))
      expect(state.createBodies).toHaveLength(1)
      expect(state.createBodies[0]).toMatchObject({
        vehicleId: 'v-plan-10',
        customerId: 'cust-plan',
        status: 'SCHEDULED',
        createPickerlTask: true,
        scheduledStartAt: '2027-01-08T08:00:00.000Z',
      })
      expect(state.createBodies[0]).not.toHaveProperty('appointmentTypeId')
      await expect(plannedRow(page)).toBeInViewport()
      if (width >= 768) await expect(plannedRow(page).getByRole('button', { name: OPEN_ORDER })).toBeVisible()
      await expect(plannedRow(page).getByRole('link', { name: PLAN })).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(testInfo, `pickerl-plan-booked-back-on-list-de-${width}`, page)
    })

    test(`saving "Termin vereinbart" opens the prefilled planner at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { errors } = await setup(page)
      await openList(page)

      await recordAppointmentContact(page)

      await expectPrefilledPlanner(page)
      expect(errors).toEqual([])
      await attach(testInfo, `pickerl-contact-booked-opens-planner-de-${width}`, page)
    })
  }

  test('saving "Termin vereinbart" shows the already booked order', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const { errors } = await setup(page, { openOrder: openOrder(BOOKED_START) })
    await mockWorkshopOrderPage(page, 'wo-9', 'WO-2026-0009')
    await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: planner.bays })
    await mockJson(page, '/api/workshop/orders/wo-9', {
      ...createMockWorkshopOrder({
        id: 'wo-9',
        order_number: 'WO-2026-0009',
        status: 'SCHEDULED',
        customer: { id: 'cust-plan', first_name: 'Anna', last_name: 'Termin', type: 'PRIVATE' },
        vehicle: createMockVehicle({ id: 'v-plan-10', make: 'VW', model: 'Golf', plate: 'W-PL10' }),
      }),
      bayId: 'bay-plan',
      scheduledStartAt: BOOKED_START,
      scheduledEndAt: BOOKED_END,
      customer_id: 'cust-plan',
      bay_id: 'bay-plan',
      scheduled_start_at: BOOKED_START,
      scheduled_end_at: BOOKED_END,
      tasks: [{ id: 'task-57a', title: '§57a Begutachtung', done: false, status: 'NOT_STARTED', lineItems: [], mechanicNotes: '' }],
    })
    await openList(page)
    await expect(plannedRow(page).getByRole('link', { name: PLAN })).toHaveCount(0)

    await recordAppointmentContact(page)

    await expect(page).toHaveURL(/\/workshop\/orders\/wo-9/)
    await expect(page.getByTestId('order-header-plate')).toHaveText('W-PL10')
    await expect(page.getByTestId('order-status-trigger')).toContainText('Geplant')
    await openMoreDetails(page)
    await expect(page.getByTestId('order-date-picker')).toContainText(/8\. J[aä]n\.? 2027/)
    await expect(page.getByText('§57a Begutachtung').filter({ visible: true }).first()).toBeVisible()
    // The order page loads more than this spec mocks; its own reads are not part of the flow under test.
    expect(errors.filter((error) => error.includes('pickerl'))).toEqual([])
    await testInfo.attach('pickerl-contact-booked-shows-order-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  for (const width of [375, 1280]) {
    test(`an open order without appointment is planned and returns to the list at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { errors, state } = await setup(page, { openOrder: openOrder(null) })
      await openList(page)

      await recordAppointmentContact(page)

      await expect(page).toHaveURL(/\/workshop\/planner/)
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('heading', { name: deWorkshop.planner.createSheet.scheduleTitle })).toBeVisible()
      await expect(sheet.getByText(/WO-2026-0009/)).toBeVisible()
      await attach(testInfo, `pickerl-plan-open-order-without-slot-de-${width}`, page)
      await book(page, deWorkshop.planner.createSheet.scheduleButton)

      await expect(page).toHaveURL(new RegExp('/vehicles/pickerl-due\\?search=W-PL'))
      expect(state.scheduleBodies).toHaveLength(1)
      expect(state.scheduleBodies[0]).toMatchObject({ bayId: 'bay-plan', scheduledStartAt: BOOKED_START })
      expect(state.createBodies).toHaveLength(0)
      await expect(plannedRow(page)).toBeInViewport()
      if (width >= 768) await expect(plannedRow(page).getByRole('button', { name: OPEN_ORDER })).toBeVisible()
      await expect(plannedRow(page).getByRole('link', { name: PLAN })).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(testInfo, `pickerl-plan-open-order-booked-de-${width}`, page)
    })
  }

  test('an order that already exists is not reported as booked', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const { errors } = await setup(page, { createdAlready: true })
    await openList(page)
    await plannedRow(page).getByRole('link', { name: PLAN }).click()
    await expectPrefilledPlanner(page)

    await book(page)

    const alert = page.getByTestId('planner-schedule-error')
    await expect(alert).toContainText('WO-2026-0009')
    await expect(page).toHaveURL(/\/workshop\/planner/)
    await expect(page.getByText(deWorkshop.planner.createSheet.toastScheduled)).toHaveCount(0)
    expect(errors).toEqual([])
    await alert.scrollIntoViewIfNeeded()
    await attach(testInfo, 'pickerl-plan-order-exists-de-1280', page)
  })

  test('a refused booking keeps the planner open with the reason', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const { errors, state } = await setup(page, { createStatus: 409, expected: { status: 409, urlSuffix: '/api/workshop/orders' } })
    await openList(page)
    await plannedRow(page).getByRole('link', { name: PLAN }).click()
    await expectPrefilledPlanner(page)

    await book(page)

    await expect(page.getByText('Für dieses Fahrzeug besteht bereits ein offener Werkstattauftrag (WO-2026-0042).')).toBeVisible()
    await expect(page).toHaveURL(/\/workshop\/planner/)
    expect(state.createBodies).toHaveLength(1)
    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    expect(errors).toEqual([])
    await attach(testInfo, 'pickerl-plan-create-refused-de-1280', page)
  })

  test('the row menu offers "Termin planen" too', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const { errors } = await setup(page)
    await openList(page)

    await page.locator('tr[data-table-row="true"]').filter({ hasText: 'W-PL10' }).getByRole('button', { name: /Aktionen für/ }).click()
    await expect(page.getByRole('menuitem', { name: PLAN })).toBeVisible()
    await attach(testInfo, 'pickerl-due-plan-row-menu-de-1280', page)
    await page.getByRole('menuitem', { name: PLAN }).click()

    await expectPrefilledPlanner(page)
    expect(errors).toEqual([])
  })
})
