import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

const BAY = createMockBay({ id: 'bay-rows-1', name: 'Bay 01', isActive: true, sortOrder: 1 })
const DATE = '2026-12-07'
const SICK = { id: 'mech-sick', name: 'Florian Brandl' }
const BUSY = { id: 'mech-busy', name: 'Lukas Hofer' }

function booking(id: string, start: string, end: string, mechanic?: { id: string; name: string }) {
  return {
    orderId: `order-${id}`,
    orderNumber: `WO-2026-${id}`,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    bayId: BAY.id,
    mechanicId: mechanic?.id ?? null,
    mechanicName: mechanic?.name ?? null,
    scheduledStartAt: `2026-12-07T${start}:00.000Z`,
    scheduledEndAt: `2026-12-07T${end}:00.000Z`,
    vehicle: { id: `veh-${id}`, make: 'VW', model: 'Golf', year: 2020, plate: `W-${id}A` },
  }
}

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function setup(page: Page, withBookings: boolean) {
  const planner = {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-13T23:00:00.000Z' },
    bays: [BAY],
    openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '16:00' })),
    holidays: [],
    employeesAway: [{ employeeId: SICK.id, name: SICK.name, startOn: DATE, endOn: '2026-12-08', leaveId: 'leave-1' }],
    bookings: withBookings
      ? [booking('0001', '08:00', '10:00', BUSY), booking('0002', '11:00', '12:30', BUSY), booking('0003', '08:00', '09:00')]
      : [],
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(json({ timezone: planner.timezone, slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: planner.openings })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill(json(planner)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(json({ bays: [BAY], mechanics: [SICK, BUSY].map((m, i) => ({ ...m, role: 'MECHANIC', isActive: true, sortOrder: i })) })),
  )
  await page.addInitScript(() => {
    if (!window.localStorage.getItem('workshop-planner-view')) window.localStorage.setItem('workshop-planner-view', 'week')
    window.localStorage.setItem('acp:sidebar-collapsed', 'true')
  })
}

function collectProblems(page: Page) {
  const problems: string[] = []
  page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`))
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (res) => res.status() >= 400 && problems.push(`http ${res.status()}: ${res.url()}`))
  return problems
}

for (const width of [375, 1280]) {
  test(`WHEN the week view is grouped by mechanic THEN rows, absence, hours, initials and the choice survive a reload at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const problems = collectProblems(page)
    await setup(page, true)
    await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

    await page.getByRole('radio', { name: 'Mechaniker' }).click()

    await expect(page.getByTestId(`planner-mechanic-row-${BUSY.id}`)).toHaveText('Lukas Hofer')
    await expect(page.getByTestId('planner-mechanic-row-none')).toHaveText('Ohne Mechaniker')
    await expect(page.getByTestId(`planner-mechanic-cell-${SICK.id}__${DATE}`)).toHaveAttribute('data-away', 'true')
    await expect(page.getByTestId(`planner-mechanic-hours-${BUSY.id}__${DATE}`)).toHaveText('3,5 h')
    await expect(page.getByTestId('planner-mechanic-initials-order-0001')).toHaveText('LH')
    await expect(page.getByTestId(`planner-mechanic-cell-none__${DATE}`).getByTestId('planner-booking-order-0003')).toBeVisible()
    await testInfo.attach(`planner-mechanic-rows-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await page.reload()
    await expect(page.getByTestId('planner-mechanic-grid')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Mechaniker' })).toHaveAttribute('data-state', 'on')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(problems).toEqual([])
  })
}

test('WHEN the week view is grouped by bay THEN week cards show the mechanic initials', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await setup(page, true)
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

  await expect(page.getByTestId('planner-mechanic-initials-order-0001')).toHaveText('LH')
  await expect(page.getByTestId('planner-mechanic-grid')).toHaveCount(0)
  await testInfo.attach('planner-week-bay-initials-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('WHEN the week has no orders THEN every mechanic still gets an empty row', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 })
  await setup(page, false)
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)
  await page.getByRole('radio', { name: 'Mechaniker' }).click()

  await expect(page.getByTestId(`planner-mechanic-row-${BUSY.id}`)).toBeVisible()
  await expect(page.getByTestId(`planner-mechanic-row-${SICK.id}`)).toBeVisible()
  await expect(page.getByTestId(`planner-mechanic-hours-${BUSY.id}__${DATE}`)).toHaveCount(0)
  await testInfo.attach('planner-mechanic-rows-empty-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})
