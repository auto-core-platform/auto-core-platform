import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockPlannerBooking } from './utils/mock-factories'
import { mockPlannerApi } from './utils/planner-mocks'
import { pageOverflow } from './utils/phone-layout'

const BAY = createMockBay({ id: 'bay-date-1', name: 'Bühne 1', isActive: true, sortOrder: 1 })
const DAY_A = '2026-12-07'
const MECHANIC = { id: 'mech-date', name: 'Lukas Hofer' }
const SLOT = `planner-slot-${BAY.id}__2026-12-07T08:00:00.000Z`

const emptyDay = {
  timezone: 'Europe/Vienna',
  slotMinutes: 60,
  range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-07T23:00:00.000Z' },
  bays: [BAY],
  openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '16:00' })),
  holidays: [],
  employeesAway: [] as unknown[],
  bookings: [] as unknown[],
}

/** Friday 11.12.: the mechanic is on leave and the bay is taken 08:00–13:00 local. */
const busyDay = {
  ...emptyDay,
  employeesAway: [{ employeeId: MECHANIC.id, name: MECHANIC.name, startOn: '2026-12-11', endOn: '2026-12-11', leaveId: 'leave-1' }],
  bookings: [
    createMockPlannerBooking({
      id: '0011',
      orderId: 'order-date-busy',
      orderNumber: 'WO-2026-0011',
      bayId: BAY.id,
      mechanicId: MECHANIC.id,
      mechanicName: MECHANIC.name,
      scheduledStartAt: '2026-12-11T07:00:00.000Z',
      scheduledEndAt: '2026-12-11T12:00:00.000Z',
    }),
  ],
}

type Gate = { status: number; hold?: Promise<void> }

/** Opens the create sheet on day A; requests for day B answer as `gate` says at that moment. */
async function openSheetOnDayA(page: Page, gate: Gate) {
  await page.clock.setFixedTime(new Date('2026-12-01T08:00:00.000Z'))
  await mockPlannerApi(page, { planner: emptyDay, bays: [BAY], mechanics: [MECHANIC], viewMode: 'day' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), async (route) => {
    const from = new URL(route.request().url()).searchParams.get('from') ?? ''
    if (!from.startsWith('2026-12-10')) return route.fulfill({ json: emptyDay })
    await gate.hold
    return route.fulfill(gate.status === 200 ? { json: busyDay } : { status: gate.status, json: { statusCode: gate.status } })
  })
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DAY_A}`)
  await page.getByTestId(SLOT).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').nth(1).click()
  await page.getByRole('option', { name: MECHANIC.name }).click()
  return dialog
}

async function changeDateToDayB(page: Page) {
  await page.locator('#planner-start').fill('11.12.2026')
  await page.locator('#planner-end').fill('11.12.2026')
}

for (const width of [375, 1280]) {
  test(`AUT-4119: WHEN the date changes to a day with leave and a taken bay THEN both are reported at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const problems: string[] = []
    page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`))
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('response', (res) => res.status() >= 400 && problems.push(`http ${res.status()}: ${res.url()}`))
    let release = () => {}
    const gate: Gate = { status: 200, hold: new Promise<void>((resolve) => (release = resolve)) }
    const dialog = await openSheetOnDayA(page, gate)
    await expect(dialog.getByRole('alert')).toHaveCount(0)

    await changeDateToDayB(page)

    const checking = dialog.getByTestId('planner-slot-checking')
    await expect(checking).toHaveText('Abwesenheit und Belegung werden geprüft …')
    await expect(dialog.getByText(/\bfrei\b/i)).toHaveCount(0)
    await checking.scrollIntoViewIfNeeded()
    await testInfo.attach(`planner-dialog-date-checking-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    release()

    await expect(checking).toHaveCount(0)
    await expect(dialog.getByText('Arbeitsplatz belegt', { exact: true })).toBeVisible()
    await expect(dialog.getByText(/WO-2026-0011/).first()).toBeVisible()
    await expect(dialog.getByRole('alert').filter({ hasText: MECHANIC.name }).filter({ hasText: '11.12.2026' })).toBeVisible()
    await expect(dialog.getByRole('alert')).toHaveCount(3)
    await dialog.getByRole('alert').last().scrollIntoViewIfNeeded()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(problems).toEqual([])
    await testInfo.attach(`planner-dialog-date-conflicts-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-4119: WHEN the chosen day cannot be loaded THEN the sheet says it is unchecked and can retry', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const gate: Gate = { status: 500 }
  const dialog = await openSheetOnDayA(page, gate)

  await changeDateToDayB(page)

  const unchecked = dialog.getByTestId('planner-slot-unchecked')
  await expect(unchecked).toContainText('Abwesenheit und Belegung nicht geprüft.')
  const retry = unchecked.getByRole('button', { name: 'Erneut prüfen' })
  expect((await retry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await unchecked.scrollIntoViewIfNeeded()
  await testInfo.attach('planner-dialog-date-unchecked-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  gate.status = 200
  await retry.click()

  await expect(unchecked).toHaveCount(0)
  await expect(dialog.getByText('Arbeitsplatz belegt', { exact: true })).toBeVisible()
})

test('AUT-4131: WHEN 3 h is picked in a new order from the 14.01. view THEN the first free time fills bay, date and time at 375px', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const problems: string[] = []
  page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`))
  page.on('response', (res) => res.status() >= 400 && problems.push(`http ${res.status()}: ${res.url()}`))
  await page.clock.setFixedTime(new Date('2026-12-01T08:00:00.000Z'))
  await mockPlannerApi(page, { planner: emptyDay, bays: [BAY], mechanics: [MECHANIC], viewMode: 'day' })
  let asked = new URLSearchParams()
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner/slots'), (route) => {
    asked = new URL(route.request().url()).searchParams
    const slots = ['14', '15', '18'].map((day) => ({
      bayId: BAY.id, bayName: BAY.name, startAt: `2027-01-${day}T07:00:00.000Z`, endAt: `2027-01-${day}T10:00:00.000Z`,
    }))
    return route.fulfill({ json: { timezone: 'Europe/Vienna', durationMinutes: 180, workdayMinutes: 480, slots, hasMore: true } })
  })
  await new AutoCorePage(page, 'Werkstattplaner').navigate('/workshop/planner?date=2027-01-14')
  await page.getByRole('button', { name: 'Werkstattauftrag' }).first().click()
  const dialog = page.getByRole('dialog')

  await dialog.getByRole('button', { name: '3 h', exact: true }).click()
  const offered = dialog.getByTestId('planner-slot-suggestions').getByRole('button')
  await expect(offered).toHaveCount(3)
  await offered.first().click()

  await expect(dialog.locator('#planner-start')).toHaveValue('14.01.2027')
  await expect(dialog.locator('#planner-start-time')).toHaveValue('08:00')
  await expect(dialog.locator('#planner-end-time')).toHaveValue('11:00')
  await expect(dialog.getByRole('combobox').filter({ hasText: BAY.name })).toBeVisible()
  expect(asked.get('fromDate')).toBe('2027-01-14')
  await expect.poll(async () => Math.round((await offered.first().boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await offered.first().scrollIntoViewIfNeeded()
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  expect(problems).toEqual([])
  await testInfo.attach('aut-4131-planner-free-times-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
