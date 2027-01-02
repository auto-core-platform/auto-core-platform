import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockEmployee, createMockPlannerBooking } from './utils/mock-factories'
import { mockPlannerApi } from './utils/planner-mocks'
import { pageOverflow } from './utils/phone-layout'
import { heightOf } from './utils/height-of'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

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
  mechanicDays: [{ mechanicId: FREE.id, date: DATE, freeMinutes: 480, orderCount: 0 }],
  employeesAway: [{ employeeId: SICK.id, name: SICK.name, startOn: DATE, endOn: '2026-12-08', leaveId: 'leave-1' }],
  bookings: [
    createMockPlannerBooking({
      id: '0010',
      orderId: ORDER_ID,
      bayId: BAY.id,
      mechanicId: SICK.id,
      mechanicName: SICK.name,
      scheduledStartAt: '2026-12-07T08:00:00.000Z',
      scheduledEndAt: '2026-12-07T09:00:00.000Z',
      vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-10AA' },
    }),
  ],
}

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function setup(page: Page, assignStatus = 200, data: typeof planner = planner) {
  const assigns: Array<Record<string, unknown>> = []
  await mockPlannerApi(page, { planner: data, bays: data.bays, mechanics: [SICK, FREE], viewMode: 'day' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
    assigns.push(route.request().postDataJSON())
    return route.fulfill(
      assignStatus === 200
        ? json({ id: ORDER_ID, mechanicId: FREE.id })
        : json({ statusCode: assignStatus, message: 'Mechanic unavailable' }, assignStatus),
    )
  })
  return assigns
}

async function openMenu(page: Page, press: 'click' | 'tap' = 'click') {
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)
  await page.getByTestId(`planner-booking-menu-${ORDER_ID}`)[press]()
  await expect(page.getByTestId(`planner-mechanic-option-${FREE.id}`)).toBeVisible()
}

for (const width of [375, 1280]) {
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
    await testInfo.attach(`planner-mechanic-menu-absence-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId(`planner-mechanic-option-${FREE.id}`).click()

    await expect.poll(() => assigns).toEqual([{ orderId: ORDER_ID, mechanicId: FREE.id, expectedMechanicId: SICK.id }])
    await expect(page).toHaveURL(/\/workshop\/planner/)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(problems).toEqual([])
    await testInfo.attach(`planner-mechanic-reassigned-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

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

const ORDER_PATH = `/api/workshop/orders/${ORDER_ID}`

/** Drops in the past are refused, so the drag tests pin "now" before the planner day. */
async function pinClock(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-01T08:00:00.000Z'))
}

async function dragCardTo(page: Page, orderId: string, targetTestId: string) {
  const source = await page.getByTestId(`planner-booking-${orderId}`).first().boundingBox()
  const target = await page.getByTestId(targetTestId).boundingBox()
  if (!source || !target) throw new Error('drag source or target not visible')
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 })
  await page.mouse.up()
}

async function trackPatches(page: Page) {
  const patches: Array<Record<string, unknown>> = []
  await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), (route) => {
    if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON())
    return route.fulfill(json({ id: ORDER_ID, status: 'SCHEDULED' }))
  })
  return patches
}

// The 08:00 slot is left of the card, so the drag stays clear of the sideways auto-scroll edge at 375px.
const DROP_SLOT = `planner-slot-${BAY.id}__2026-12-07T07:00:00.000Z`

for (const width of [375, 1280]) {
  test(`AUT-2069: WHEN a card is dropped on the absent mechanic's day THEN a question offers another mechanic at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const problems: string[] = []
    page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`))
    page.on('response', (res) => res.status() >= 400 && problems.push(`http ${res.status()}: ${res.url()}`))
    await pinClock(page)
    const assigns = await setup(page)
    const patches = await trackPatches(page)
    await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

    await dragCardTo(page, ORDER_ID, DROP_SLOT)

    const dialog = page.getByTestId('planner-move-mechanic-dialog')
    await expect(dialog).toContainText('Florian Brandl ist am 07.12.2026 abwesend')
    expect(patches).toEqual([])
    const option = page.getByTestId(`planner-move-mechanic-option-${FREE.id}`)
    expect((await option.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach(`planner-drop-away-question-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await option.click()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({ scheduledStartAt: '2026-12-07T07:00:00.000Z' })
    await expect.poll(() => assigns).toEqual([{ orderId: ORDER_ID, mechanicId: FREE.id, expectedMechanicId: SICK.id }])
    expect(problems).toEqual([])
  })
}

test('AUT-2069: WHEN the question is cancelled THEN nothing is moved', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  await pinClock(page)
  const assigns = await setup(page)
  const patches = await trackPatches(page)
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

  await dragCardTo(page, ORDER_ID, DROP_SLOT)
  await page.getByRole('button', { name: 'Abbrechen' }).click()

  await expect(page.getByTestId('planner-move-mechanic-dialog')).toHaveCount(0)
  expect(patches).toEqual([])
  expect(assigns).toEqual([])
  await testInfo.attach('planner-drop-away-cancelled-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2069: WHEN "ohne Mechaniker" is chosen THEN the order moves and is unassigned', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  await pinClock(page)
  const assigns = await setup(page)
  const patches = await trackPatches(page)
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

  await dragCardTo(page, ORDER_ID, DROP_SLOT)
  await page.getByRole('button', { name: 'Ohne Mechaniker' }).click()

  await expect.poll(() => patches.length).toBe(1)
  await expect.poll(() => assigns).toEqual([{ orderId: ORDER_ID, mechanicId: null, expectedMechanicId: SICK.id }])
  await expect(page.getByTestId('planner-move-mechanic-dialog')).toHaveCount(0)
  await testInfo.attach('planner-drop-without-mechanic-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2069: WHEN "trotzdem" is chosen THEN the order moves and keeps its mechanic', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  await pinClock(page)
  const assigns = await setup(page)
  const patches = await trackPatches(page)
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

  await dragCardTo(page, ORDER_ID, DROP_SLOT)
  await page.getByRole('button', { name: 'Trotzdem verschieben' }).click()

  await expect.poll(() => patches.length).toBe(1)
  expect(assigns).toEqual([])
  await expect(page.getByTestId('planner-move-mechanic-dialog')).toHaveCount(0)
  await testInfo.attach('planner-drop-anyway-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2069: WHEN a card is dropped into a double booking of its mechanic THEN a question names the other order', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  const bay2 = createMockBay({ id: 'bay-mech-2', name: 'Bay 02', isActive: true, sortOrder: 2 })
  const base = planner.bookings[0]!
  const data = {
    ...planner,
    bays: [BAY, bay2],
    employeesAway: [],
    bookings: [
      { ...base, mechanicId: FREE.id, mechanicName: FREE.name },
      {
        ...base,
        orderId: 'order-mech-2',
        orderNumber: 'WO-2026-0011',
        bayId: bay2.id,
        mechanicId: FREE.id,
        mechanicName: FREE.name,
        scheduledStartAt: '2026-12-07T07:00:00.000Z',
        scheduledEndAt: '2026-12-07T08:00:00.000Z',
      },
    ],
  }
  await pinClock(page)
  await setup(page, 200, data)
  const patches = await trackPatches(page)
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

  await dragCardTo(page, ORDER_ID, DROP_SLOT)

  const dialog = page.getByTestId('planner-move-mechanic-dialog')
  await expect(dialog).toContainText('Lukas Hofer ist am 07.12.2026 schon belegt')
  await expect(dialog).toContainText('WO-2026-0011')
  expect(patches).toEqual([])
  await testInfo.attach('planner-drop-overlap-question-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2069: WHEN the move fails THEN the mechanic is not changed', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  await pinClock(page)
  const assigns = await setup(page)
  await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), (route) =>
    route.request().method() === 'PATCH' ? route.fulfill(json({ statusCode: 409, message: 'Bay taken' }, 409)) : route.fallback(),
  )
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

  await dragCardTo(page, ORDER_ID, DROP_SLOT)
  await page.getByRole('button', { name: 'Ohne Mechaniker' }).click()

  await expect(page.getByTestId('planner-move-mechanic-dialog')).toHaveCount(0)
  await page.waitForTimeout(500)
  expect(assigns).toEqual([])
  await testInfo.attach('planner-drop-move-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2069: WHEN the member may not assign mechanics THEN the drop question only offers moving anyway or cancelling', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  await pinClock(page)
  await setup(page)
  await page.addInitScript(() =>
    window.localStorage.setItem('e2e-permissions-override', JSON.stringify(['workshop.planner.read', 'workshop.order.read', 'workshop.board.read'])),
  )
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

  await dragCardTo(page, ORDER_ID, DROP_SLOT)

  await expect(page.getByTestId('planner-move-mechanic-dialog')).toBeVisible()
  await expect(page.getByTestId(`planner-move-mechanic-option-${FREE.id}`)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Ohne Mechaniker' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Trotzdem verschieben' })).toBeVisible()
  await testInfo.attach('planner-drop-question-readonly-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test.describe('AUT-2413: planner card menu on a touch tablet', () => {
  test.use({ hasTouch: true, viewport: { width: 768, height: 1024 } })

  test('WHEN the card menu is opened at 768×1024 with touch THEN every menu item is at least 44px high', async ({ page }, testInfo) => {
    const problems: string[] = []
    page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`))
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    await setup(page)
    await openMenu(page)
    const items = page.getByRole('menuitem')
    expect(await items.count()).toBeGreaterThanOrEqual(4)
    for (const item of await items.all()) {
      const box = await item.boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    await expect(page.getByRole('menuitem', { name: 'Zuweisung entfernen' })).toBeVisible()
    await testInfo.attach('planner-card-menu-touch-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems.filter((entry) => !entry.includes('502'))).toEqual([])
  })
})

test.describe('planner card menu on a phone', () => {
  // tap() instead of click(): a toast that opens under a resting mouse pointer never closes, here it would cover the card menu.
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } })

  test('AUT-4124: WHEN the order goes to a mechanic booked at that time THEN the planner asks, names the mechanic and can undo', async ({ page }, testInfo) => {
    const problems: string[] = []
    page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`))
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('response', (res) => res.status() >= 400 && problems.push(`http ${res.status()}: ${res.url()}`))
    const base = planner.bookings[0]!
    const data = {
      ...planner,
      employeesAway: [],
      bookings: [
        base,
        {
          ...base,
          orderId: 'order-mech-2',
          orderNumber: 'WO-2026-0011',
          mechanicId: FREE.id,
          mechanicName: FREE.name,
          scheduledStartAt: '2026-12-07T07:00:00.000Z',
          scheduledEndAt: '2026-12-07T10:00:00.000Z',
        },
      ],
    }
    const assigns = await setup(page, 200, data)
    await openMenu(page, 'tap')

    const option = page.getByTestId(`planner-mechanic-option-${FREE.id}`)
    await expect(option).toContainText('belegt 08:00–11:00')
    await option.tap()

    const dialog = page.getByTestId('planner-busy-mechanic-dialog')
    await expect(dialog).toContainText('Lukas Hofer ist am 07.12.2026 schon belegt')
    await expect(dialog).toContainText('WO-2026-0011')
    expect(assigns).toEqual([])
    const confirm = dialog.getByRole('button', { name: 'Trotzdem zuweisen' })
    await expect.poll(async () => Math.round((await confirm.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('planner-menu-booked-question-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await confirm.tap()
    await expect.poll(() => assigns).toEqual([{ orderId: ORDER_ID, mechanicId: FREE.id, expectedMechanicId: SICK.id }])
    await expect(page.getByText('Lukas Hofer zugewiesen')).toBeVisible()
    await testInfo.attach('planner-menu-assigned-undo-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Rückgängig' }).tap()
    await expect.poll(() => assigns[1]).toEqual({ orderId: ORDER_ID, mechanicId: SICK.id, expectedMechanicId: FREE.id })
    // The page must stay usable once the menu and the dialog are gone.
    await page.getByTestId(`planner-booking-menu-${ORDER_ID}`).tap()
    await expect(option).toBeVisible()
    await expect(page).toHaveURL(/\/workshop\/planner/)
    expect(problems).toEqual([])
  })
})

test('AUT-4906: WHEN "Meine" is chosen THEN the own appointment stands out, and WHEN nothing matches THEN the planner says so and resets', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const problems: string[] = []
  page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`))
  page.on('response', (res) => res.status() >= 400 && problems.push(`http ${res.status()}: ${res.url()}`))
  const copy = deWorkshop.serviceAdvisor
  const paul = createMockEmployee({ id: '22222222-2222-4222-8222-222222222222', name: 'Paul Steiner', role: 'SERVICE_ADVISOR' })
  await setup(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [paul], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => {
    const advisor = new URL(route.request().url()).searchParams.get('serviceAdvisorIds')
    return route.fulfill(json(advisor ? { ...planner, serviceAdvisorOrderIds: advisor === 'me' ? [ORDER_ID] : [] } : planner))
  })
  await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)

  const filter = page.getByRole('combobox', { name: copy.label })
  const card = page.getByTestId(`planner-booking-${ORDER_ID}`).first()
  const status = page.getByTestId('planner-advisor-status')
  await expect.poll(heightOf(filter)).toBeGreaterThanOrEqual(44)
  await filter.click()
  await page.getByRole('option', { name: copy.mine, exact: true }).click()
  await expect(status).toContainText(copy.planner.matches_one.replace('{{count}}', '1'))
  await expect(card).toHaveAttribute('data-affected-focus', 'affected')

  await filter.click()
  await page.getByRole('option', { name: 'Paul Steiner' }).click()
  await expect(status).toContainText(copy.planner.noMatch)
  await expect(card).toHaveAttribute('data-affected-focus', 'other')
  await expect(page).toHaveURL(new RegExp(`advisor=${paul.id}`))
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  await status.scrollIntoViewIfNeeded()
  await testInfo.attach('planner-advisor-no-match-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await status.getByRole('button', { name: copy.planner.reset }).click()
  await expect(status).toHaveCount(0)
  await expect(page).not.toHaveURL(/advisor=/)
  await expect(card).not.toHaveAttribute('data-affected-focus')
  expect(problems).toEqual([])
})
