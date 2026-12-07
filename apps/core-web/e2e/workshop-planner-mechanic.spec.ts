import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

const BAY = createMockBay({ id: 'bay-mech-1', name: 'Bay 01', isActive: true, sortOrder: 1 })
const DATE = '2026-12-07'
const ORDER_ID = 'order-mech-1'
const SICK = { id: 'mech-sick', name: 'Florian Brandl' }
const FREE = { id: 'mech-free', name: 'Lukas Hofer' }

const planner = {
  timezone: 'Europe/Vienna',
  slotMinutes: 60,
  range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-07T23:00:00.000Z' },
  bays: [BAY],
  openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '16:00' })),
  holidays: [],
  employeesAway: [{ employeeId: SICK.id, name: SICK.name, startOn: DATE, endOn: '2026-12-08', leaveId: 'leave-1' }],
  bookings: [
    {
      orderId: ORDER_ID,
      orderNumber: 'WO-2026-0010',
      status: 'SCHEDULED',
      occupancyKind: 'BOOKING',
      bayId: BAY.id,
      mechanicId: SICK.id,
      mechanicName: SICK.name,
      scheduledStartAt: '2026-12-07T08:00:00.000Z',
      scheduledEndAt: '2026-12-07T09:00:00.000Z',
      vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-10AA' },
    },
  ],
}

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function setup(page: Page, assignStatus = 200) {
  const assigns: Array<Record<string, unknown>> = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(json({ timezone: planner.timezone, slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: planner.openings })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill(json(planner)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(
      json({
        bays: [BAY],
        mechanics: [SICK, FREE].map((m, i) => ({ ...m, role: 'MECHANIC', isActive: true, sortOrder: i })),
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
    assigns.push(route.request().postDataJSON())
    return route.fulfill(
      assignStatus === 200
        ? json({ id: ORDER_ID, mechanicId: FREE.id })
        : json({ statusCode: assignStatus, message: 'Mechanic unavailable' }, assignStatus),
    )
  })
  await page.addInitScript(() => {
    window.localStorage.setItem('workshop-planner-view', 'day')
    window.localStorage.setItem('acp:sidebar-collapsed', 'true')
  })
  return assigns
}

async function openMenu(page: Page) {
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)
  await page.getByTestId(`planner-booking-menu-${ORDER_ID}`).click()
  await expect(page.getByTestId(`planner-mechanic-option-${FREE.id}`)).toBeVisible()
}

const VIEWPORTS = [
  { width: 375, menuShot: 'planner-mechanic-menu-absence-de-375', doneShot: 'planner-mechanic-reassigned-de-375' },
  { width: 1280, menuShot: 'planner-mechanic-menu-absence-de-1280', doneShot: 'planner-mechanic-reassigned-de-1280' },
]

for (const { width, menuShot, doneShot } of VIEWPORTS) {
  test(`WHEN the mechanic is sick THEN the planner card menu lists absence and reassigns without leaving the planner at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const problems: string[] = []
    page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`))
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('response', (res) => res.status() >= 400 && problems.push(`http ${res.status()}: ${res.url()}`))
    const assigns = await setup(page)
    await openMenu(page)

    await expect(page.getByTestId(`planner-mechanic-option-${SICK.id}`)).toHaveAttribute('data-disabled', '')
    await expect(page.getByTestId(`planner-mechanic-option-${SICK.id}`)).toContainText('Abwesend')
    await expect(page.getByTestId(`planner-mechanic-option-${FREE.id}`)).toContainText('8:00 h frei')
    const box = await page.getByTestId(`planner-mechanic-option-${FREE.id}`).boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(width === 375 ? 44 : 28)
    await testInfo.attach(menuShot, { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId(`planner-mechanic-option-${FREE.id}`).click()

    await expect.poll(() => assigns).toEqual([{ orderId: ORDER_ID, mechanicId: FREE.id }])
    await expect(page).toHaveURL(/\/workshop\/planner/)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(problems).toEqual([])
    await testInfo.attach(doneShot, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN the server rejects the assignment THEN an error toast shows and the planner stays', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setup(page, 409)
  await openMenu(page)

  await page.getByTestId(`planner-mechanic-option-${FREE.id}`).click()

  await expect(page.locator('[data-sonner-toast]').first()).toBeVisible()
  await expect(page).toHaveURL(/\/workshop\/planner/)
  await testInfo.attach('planner-mechanic-assign-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the member may not assign mechanics THEN the menu only offers opening the order', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setup(page)
  await page.addInitScript(() =>
    window.localStorage.setItem('e2e-permissions-override', JSON.stringify(['workshop.planner.read', 'workshop.order.read', 'workshop.board.read'])),
  )
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)
  await page.getByTestId(`planner-booking-menu-${ORDER_ID}`).click()

  await expect(page.getByRole('menuitem', { name: 'Auftrag öffnen' })).toBeVisible()
  await expect(page.getByTestId(`planner-mechanic-option-${FREE.id}`)).toHaveCount(0)
  await testInfo.attach('planner-mechanic-menu-readonly-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
