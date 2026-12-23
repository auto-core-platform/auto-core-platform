import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockPlannerBooking } from './utils/mock-factories'
import { mockPlannerApi } from './utils/planner-mocks'
import { pageOverflow } from './utils/phone-layout'

const BAY = createMockBay({ id: 'bay-rows-1', name: 'Bay 01', isActive: true, sortOrder: 1 })
const DATE = '2026-12-07'
const SICK = { id: 'mech-sick', name: 'Florian Brandl' }
const BUSY = { id: 'mech-busy', name: 'Lukas Hofer' }

const booking = (id: string, start: string, end: string, mechanic?: { id: string; name: string }) =>
  createMockPlannerBooking({
    id,
    bayId: BAY.id,
    mechanicId: mechanic?.id ?? null,
    mechanicName: mechanic?.name ?? null,
    scheduledStartAt: `2026-12-07T${start}:00.000Z`,
    scheduledEndAt: `2026-12-07T${end}:00.000Z`,
  })

async function setup(page: Page, withBookings: boolean, bookings?: unknown[]) {
  const planner = {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-13T23:00:00.000Z' },
    openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '16:00' })),
    holidays: [],
    bays: [BAY],
    employeesAway: [{ employeeId: SICK.id, name: SICK.name, startOn: DATE, endOn: '2026-12-08', leaveId: 'leave-1' }],
    bookings: bookings ?? (withBookings
      ? [booking('0001', '08:00', '10:00', BUSY), booking('0002', '11:00', '12:30', BUSY), booking('0003', '08:00', '09:00')]
      : []),
  }
  await mockPlannerApi(page, { planner, bays: [BAY], mechanics: [SICK, BUSY], viewMode: 'week' })
}

/** Waits until the toggle shows the state and its colour transition has finished, so screenshots are not caught halfway. */
async function settleRowToggle(page: Page, name: 'Mechaniker' | 'Arbeitsplatz') {
  await expect(page.getByRole('radio', { name })).toHaveAttribute('data-state', 'on')
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)))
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
    await settleRowToggle(page, 'Mechaniker')
    await testInfo.attach(`planner-mechanic-rows-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await page.reload()
    await expect(page.getByTestId('planner-mechanic-grid')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Mechaniker' })).toHaveAttribute('data-state', 'on')
    await expect(page.getByTestId(`planner-mechanic-row-${BUSY.id}`)).toBeVisible()
    await settleRowToggle(page, 'Mechaniker')
    await testInfo.attach(`planner-mechanic-rows-reload-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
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
  await settleRowToggle(page, 'Arbeitsplatz')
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
  await settleRowToggle(page, 'Mechaniker')
  await testInfo.attach('planner-mechanic-rows-empty-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('AUT-3748 WHEN a task belongs to another mechanic THEN the planner gives them that part of the hours', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const problems = collectProblems(page)
  const split = {
    ...booking('0001', '08:00', '14:00', BUSY),
    mechanicShares: [
      { mechanicId: BUSY.id, mechanicName: BUSY.name, share: 1 / 3 },
      { mechanicId: SICK.id, mechanicName: SICK.name, share: 2 / 3 },
    ],
  }
  await setup(page, true, [split])
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)
  await page.getByRole('radio', { name: 'Mechaniker' }).click()

  await expect(page.getByTestId(`planner-mechanic-hours-${BUSY.id}__${DATE}`)).toHaveText('2 h')
  await expect(page.getByTestId(`planner-mechanic-hours-${SICK.id}__${DATE}`)).toHaveText('4 h')
  await settleRowToggle(page, 'Mechaniker')
  await testInfo.attach('aut-3748-planner-split-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  expect(problems).toEqual([])
})
