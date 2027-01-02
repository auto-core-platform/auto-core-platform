import { test, expect, type Locator, type Page } from '@playwright/test'
import { mockEmptyPayerProposal } from './utils/start-service-mocks'
import type { PlannerBooking } from '../src/api/workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockJson, watchForErrors } from './helpers/quick-register'
import { trackErrors } from './utils/track-errors'
import { createMockBay, createMockEmployee, createMockPlannerBooking, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout'
import { TouchGestureClient } from './utils/touch-gestures'
import { expectReasonUnderButton } from './utils/reason-under-button'

import { mockScopeContextHandshake } from './utils/scope-context-handshake'

const P = DE_WORKSHOP.planner

type WindowSide = 'start' | 'end'
type PlannerScope = Pick<Page, 'locator'> | Locator

/** Fills a `YYYY-MM-DDTHH:mm` window side into the German date field (`TT.MM.JJJJ`) and the time field. */
async function fillPlannerWindow(scope: PlannerScope, side: WindowSide, value: string) {
  const [date, time] = value.split('T')
  const [year, month, day] = date.split('-')
  await scope.locator(`#planner-${side}`).fill(`${day}.${month}.${year}`)
  await scope.locator(`#planner-${side}-time`).fill(time)
}

/** The window side as `YYYY-MM-DDTHH:mm`, read from the German date field and the time field. */
async function plannerWindowValue(scope: PlannerScope, side: WindowSide) {
  const [day, month, year] = (await scope.locator(`#planner-${side}`).inputValue()).split('.')
  return `${year}-${month}-${day}T${await scope.locator(`#planner-${side}-time`).inputValue()}`
}

async function expectPlannerWindow(scope: PlannerScope, side: WindowSide, value: string) {
  await expect.poll(() => plannerWindowValue(scope, side)).toBe(value)
}

test.describe('Blueprint: Workshop Planner', () => {
  const BAY_ID = 'bay-planner-001'
  const mockBay = createMockBay({
    id: BAY_ID,
    name: 'Planner Bay 01',
    isActive: true,
    sortOrder: 1,
  })

  // Fixture dates sit in August 2026: freeze "now" before them, the planner refuses drops on the past (AUT-2062).
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-08-17T04:00:00.000Z'))
  })

  const mockPlanner = {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: {
      from: '2026-08-21T05:30:00.000Z',
      to: '2026-08-22T05:30:00.000Z',
    },
    bays: [mockBay],
    openings: [
      { weekday: 1, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 2, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 3, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 4, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 6, isClosed: false, openTime: '08:00', closeTime: '12:00' },
      { weekday: 7, isClosed: true, openTime: '07:30', closeTime: '17:00' },
    ],
    holidays: [
      {
        date: '2026-12-24',
        name: 'Nationalfeiertag',
        isClosed: true,
        openTime: null,
        closeTime: null,
      },
    ],
    employeesAway: [],
    bookings: [] as PlannerBooking[],
  }

  async function setupPlannerRoutes(page: import('@playwright/test').Page, planner = mockPlanner) {
    // AUT-3776: the create sheet asks for the chosen vehicle's open orders; none unless a test overrides it.
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { total: 0, page: 1, pageSize: 5, pageCount: 0 } }),
      })
    })

    // AUT-4131: a chosen duration or type asks for the next free times.
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner/slots'), (route) =>
      route.fulfill({ json: { timezone: planner.timezone, durationMinutes: 120, workdayMinutes: 570, slots: [], hasMore: false } }),
    )

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          timezone: planner.timezone,
          slotMinutes: planner.slotMinutes,
          holidayCountryIso: 'AT',
          holidaySubdivisionCode: null,
          openingHours: planner.openings,
        }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(planner),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mechanics: [], bays: planner.bays }),
      })
    })

    // AUT-4142: the header search also asks for appointments outside the shown range; none by default.
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner/search'), (route) =>
      route.fulfill({ json: { visibleOrderIds: [], hits: [], hasMore: false } }),
    )

    await mockEmptyPayerProposal(page)
    // AUT-3682: the create sheet asks for the chosen vehicle's open notices; none unless a test overrides it.
    await page.route(/\/api\/vehicles\/[^/]+\/notices(\?.*)?$/, (route) => route.fulfill({ json: { data: [], open_count: 0 } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            vehicles: [
              {
                id: 'veh-1',
                make: 'VW',
                model: 'Golf',
                year: 2020,
                plate: 'W-12345',
                customer: {
                  id: 'cust-1',
                  first_name: 'Max',
                  last_name: 'Mustermann',
                },
              },
            ],
            customers: [],
          },
          meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
        }),
      })
    })
  }

  const secondBay = createMockBay({ id: 'bay-planner-002', name: 'Planner Bay 02', sortOrder: 2 })
  const monday = '2026-08-17'
  const tuesday = '2026-08-18'

  function layoutBooking(id: string, date: string, start: string, end: string): PlannerBooking {
    return {
      orderId: id,
      orderNumber: `WO-2026-${id}`,
      bayId: secondBay.id,
      status: 'SCHEDULED',
      occupancyKind: 'BOOKING',
      scheduledStartAt: `${date}T${start}:00.000Z`,
      scheduledEndAt: `${date}T${end}:00.000Z`,
      vehicle: { id: `veh-${id}`, make: 'VW', model: 'Golf', year: 2020, plate: `W-${id}A` },
    }
  }

  const overlapping = [
    layoutBooking('0003', monday, '05:30', '08:30'),
    layoutBooking('0011', monday, '06:00', '07:30'),
  ]

  async function openLayout(
    page: Page,
    mode: 'day' | 'week',
    bookings: PlannerBooking[],
    employeesAway: Array<Record<string, string>> = [],
  ) {
    await setupPlannerRoutes(page, { ...mockPlanner, bays: [mockBay, secondBay], bookings, employeesAway })
    await page.addInitScript((view) => {
      window.localStorage.setItem('workshop-planner-view', view)
      window.localStorage.setItem('acp:sidebar-collapsed', 'true')
    }, mode)
    await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${monday}`)
  }

  // Page errors, console errors and failed /api/workshop calls. App-shell calls the harness does not mock
  // (e.g. /api/me/sites) answer 502 from the dev proxy and are not part of the planner flow.
  function collectBrowserErrors(page: Page) {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        errors.push(message.text())
      }
    })
    page.on('response', (response) => {
      if (response.status() >= 400 && new URL(response.url()).pathname.startsWith('/api/workshop')) {
        errors.push(`${response.status()} ${response.url()}`)
      }
    })
    return errors
  }

  async function visibleBox(locator: Locator) {
    await expect(locator).toBeVisible()
    const box = await locator.boundingBox()
    if (!box) throw new Error('Expected a visible planner element')
    return box
  }

  async function expectNoPageOverflow(page: Page) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      page.viewportSize()?.width,
    )
  }

  for (const width of [1280, 375]) {
    test(`AUT-2153: WHEN a bay has a kind THEN the day row header shows it after the name at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const alignmentBay = createMockBay({ id: 'bay-planner-002', name: 'Planner Bay 02', kind: 'ALIGNMENT', isActive: true, sortOrder: 2 })
      await setupPlannerRoutes(page, { ...mockPlanner, bays: [mockBay, alignmentBay], bookings: [] })
      await page.addInitScript(() => {
        window.localStorage.setItem('workshop-planner-view', 'day')
        window.localStorage.setItem('acp:sidebar-collapsed', 'true')
      })
      await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${monday}`)

      await expect(page.getByText('Planner Bay 02 · Achsmessstand').first()).toBeVisible()
      await expect(page.getByText('Planner Bay 01 ·')).toHaveCount(0)
      await testInfo.attach(`planner-bay-kind-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const widths of [[1280], [375, 390]] as const) {
    test(`AUT-1117: overlapping day bookings stay readable at ${widths.join(' and ')}px`, async ({ page }, testInfo) => {
      for (const width of widths) {
        await test.step(`AUT-1117 day overlap readable at ${width}px`, async () => {
          await page.setViewportSize({ width, height: 812 })
          await openLayout(page, 'day', overlapping)

          const [first, second] = await Promise.all([
            visibleBox(page.getByTestId('planner-booking-0003')),
            visibleBox(page.getByTestId('planner-booking-0011')),
          ])
          expect(first.y + first.height).toBeLessThanOrEqual(second.y)

          const plainSlot = page.getByTestId(`planner-slot-${BAY_ID}__${monday}T05:30:00.000Z`)
          const overlappingSlot = page.getByTestId(`planner-slot-${secondBay.id}__${monday}T05:30:00.000Z`)
          expect((await visibleBox(overlappingSlot)).height).toBe(2 * (await visibleBox(plainSlot)).height)

          for (const booking of overlapping) {
            const card = page.getByTestId(`planner-booking-${booking.orderId}`)
            const number = card.getByText(booking.orderNumber, { exact: true })
            const plate = card.getByText(booking.vehicle.plate!, { exact: true })
            const [numberBox, plateBox] = await Promise.all([visibleBox(number), visibleBox(plate)])
            expect(numberBox.y + numberBox.height).toBeLessThanOrEqual(plateBox.y)
            expect(await number.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
            expect(await plate.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
          }
          await expectNoPageOverflow(page)
          await testInfo.attach(`aut-1117-day-overlap-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        })
      }
    })
  }

  /** The app shell fetches these; unmocked they would answer 502 and trip watchForErrors. */
  async function mockShellRoutes(page: Page) {
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', [])
  }

  const huberBooking: PlannerBooking = {
    ...layoutBooking('0031', monday, '07:00', '09:00'),
    bayId: BAY_ID,
    customer: { id: 'cust-huber', displayName: 'Johanna Huber' },
    reportedIssue: 'Bremsen quietschen',
    mechanicName: 'Lukas Hofer',
  }
  const meierBooking: PlannerBooking = {
    ...layoutBooking('0032', monday, '10:00', '11:00'),
    bayId: BAY_ID,
    customer: { id: 'cust-meier', displayName: 'Karl Meier' },
  }

  for (const [mode, width] of [['day', 1280], ['week', 375]] as const) {
    test(`AUT-2082: ${mode} card shows customer and model, peek opens before the order at ${width}px`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockShellRoutes(page)
      await page.setViewportSize({ width, height: 812 })
      await openLayout(page, mode, [huberBooking, meierBooking])

      const card = page.getByTestId('planner-booking-0031')
      await expect(card).toContainText('Johanna Huber')
      await expect(card).toContainText('VW Golf')
      await card.click()

      const peek = page.getByTestId('planner-peek-0031')
      await expect(peek).toContainText('Bremsen quietschen')
      await expect(peek).toContainText('Lukas Hofer')
      await expect(page).toHaveURL(/\/workshop\/planner/)
      expect((await visibleBox(page.getByTestId('planner-peek-open-0031'))).height).toBeGreaterThanOrEqual(44)
      await expectNoPageOverflow(page)
      await testInfo.attach(`aut-2082-peek-${mode}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByTestId('planner-peek-open-0031').click()
      await expect(page).toHaveURL(/\/workshop\/orders\/0031/)
      expect(problems.filter((problem) => !problem.includes('/api/workshop/orders'))).toEqual([])
    })
  }

  test('AUT-2086: week card shows the status as letters and the cell offers "Termin anlegen" at 375px', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await openLayout(page, 'week', [huberBooking])

    await expect(page.getByTestId('planner-booking-0031').getByTestId('planner-status-abbr')).toHaveText(/^\S{2}$/)
    await expect(page.getByRole('button', { name: P.grid.bookSlotAria }).first()).toBeAttached()
    await expect(page.getByText('Slot', { exact: false })).toHaveCount(0)
    await expectNoPageOverflow(page)
    await testInfo.attach('aut-2086-week-status-letters-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  for (const { width, height } of [
    { width: 375, height: 812 },
    { width: 1280, height: 900 },
  ]) {
    test(`AUT-2086, AUT-2629: create dialog has no subtitle and a save button distinct from the header button at ${width}px`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockShellRoutes(page)
      await page.setViewportSize({ width, height })
      await openLayout(page, 'day', [huberBooking])

      await page.getByRole('button', { name: P.page.createOrder }).first().click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: P.createSheet.title })).toBeVisible()
      await expect(dialog.getByText(/Hebebühne eintragen|appointment on a lift/)).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: P.createSheet.createButton, exact: true })).toBeVisible()
      // AUT-2526: label and object must match; the sheet creates an order, so no "Termin anlegen" button.
      await expect(dialog.getByRole('button', { name: 'Termin anlegen', exact: true })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: P.page.createOrder, exact: true })).toHaveCount(0)
      await expect(dialog.getByText('Slot', { exact: false })).toHaveCount(0)
      await testInfo.attach(`aut-${width === 375 ? '2086' : '2629'}-create-sheet-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }

  test('AUT-2082: search finds a booking folded into the week "+N" chip', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    await page.setViewportSize({ width: 1280, height: 812 })
    const crowded = [
      { ...layoutBooking('0041', monday, '05:30', '06:30'), bayId: BAY_ID, customer: { id: 'c-41', displayName: 'Anna Aigner' } },
      { ...layoutBooking('0042', monday, '07:00', '08:00'), bayId: BAY_ID, customer: { id: 'c-42', displayName: 'Berta Bauer' } },
      { ...layoutBooking('0043', monday, '09:00', '10:00'), bayId: BAY_ID, customer: { id: 'c-43', displayName: 'Cäcilia Christ' } },
    ]
    await openLayout(page, 'week', crowded)
    await expect(page.getByTestId('planner-booking-0043')).toHaveCount(0)

    await page.getByTestId('planner-booking-search').fill('christ')

    await expect(page.getByTestId('planner-booking-search-count')).toHaveText('1 Treffer')
    const hit = page.getByTestId('planner-booking-0043')
    await expect(hit).toBeVisible()
    await expect(hit).toHaveClass(/ring-primary/)
    await testInfo.attach('aut-2082-search-overflow-match-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('AUT-2082: search highlights matches, reports no match and clears', async ({ page }, testInfo) => {
    await mockShellRoutes(page)
    await page.setViewportSize({ width: 1280, height: 812 })
    await openLayout(page, 'week', [huberBooking, meierBooking])

    const search = page.getByTestId('planner-booking-search')
    await search.fill('huber')
    await expect(page.getByTestId('planner-booking-search-count')).toHaveText('1 Treffer')
    await expect(page.getByTestId('planner-booking-0031')).toHaveClass(/ring-primary/)
    await expect(page.getByTestId('planner-booking-0032')).not.toHaveClass(/ring-primary/)
    await testInfo.attach('aut-2082-search-match-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await search.fill('W-0032A')
    await expect(page.getByTestId('planner-booking-0032')).toHaveClass(/ring-primary/)

    await search.fill('zzz')
    await expect(page.getByTestId('planner-booking-search-count')).toHaveText(P.search.none)
    await testInfo.attach('aut-2082-search-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-4142: WHEN March is shown THEN a January appointment is found, listed and jumped to at 375px', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const january: PlannerBooking = {
      ...layoutBooking('0051', '2026-01-12', '07:00', '08:00'),
      bayId: BAY_ID,
      customer: { id: 'c-51', displayName: 'Lena Winkler' },
      vehicle: { id: 'veh-51', make: 'VW', model: 'Golf', year: 2020, plate: 'W-10222T' },
    }
    await openLayout(page, 'week', [])
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), async (route) => {
      const from = new URL(route.request().url()).searchParams.get('from') ?? ''
      await route.fulfill({ json: { ...mockPlanner, bays: [mockBay], bookings: from.startsWith('2026-01-1') ? [january] : [] } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner/search'), (route) => {
      const inJanuary = (new URL(route.request().url()).searchParams.get('from') ?? '').startsWith('2026-01-1')
      const hit = {
        orderId: '0051',
        orderNumber: january.orderNumber,
        scheduledStartAt: january.scheduledStartAt,
        customerName: 'Lena Winkler',
        plate: 'W-10222T',
        vehicleName: 'VW Golf',
        reportedIssue: 'Bremsen quietschen',
        onPlanner: true,
      }
      return route.fulfill({ json: { visibleOrderIds: inJanuary ? ['0051'] : [], hits: inJanuary ? [] : [hit], hasMore: false } })
    })
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-03-09')

    await page.getByTestId('planner-booking-search').fill('winkler')
    const hit = page.getByRole('link', { name: /12\.01\..*08:00, Lena Winkler, W-10222T/ })
    await expect(hit).toBeInViewport({ ratio: 1 })
    await expectNoPageOverflow(page)
    await testInfo.attach('aut-4142-search-other-week-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await hit.click()

    await expect(page).toHaveURL(/date=2026-01-12/)
    const card = page.getByTestId('planner-booking-0051')
    await expect(card).toBeInViewport()
    await expect(card).toHaveClass(/ring-primary/)
    await expect(page.getByTestId('planner-booking-search-hits')).toHaveCount(0)
    await testInfo.attach('aut-4142-jumped-to-card-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  const overlapWarning = (orderId: string) => ({
    type: 'MECHANIC_OVERLAP' as const,
    orderId,
    orderNumber: `WO-2026-${orderId}`,
    mechanicName: 'Lukas Hofer',
  })
  const doubleBooked: PlannerBooking[] = [
    { ...layoutBooking('0012', monday, '12:00', '14:00'), bayId: mockBay.id, mechanicId: 'mech-1', mechanicName: 'Lukas Hofer', warnings: [overlapWarning('0014')] },
    { ...layoutBooking('0014', monday, '12:00', '15:00'), mechanicId: 'mech-1', mechanicName: 'Lukas Hofer', warnings: [overlapWarning('0012')] },
  ]

  for (const mode of ['day', 'week'] as const) {
    for (const width of [1280, 375]) {
      test(`AUT-2068: ${mode} view marks a double-booked mechanic and counts it at ${width}px`, async ({ page }, testInfo) => {
        const problems = watchForErrors(page)
        await mockShellRoutes(page)
        await page.setViewportSize({ width, height: 812 })
        await openLayout(page, mode, doubleBooked)

        await expect(page.getByTestId('planner-overlap-notice')).toContainText('1 Überbuchung')
        for (const [id, other] of [['0012', '0014'], ['0014', '0012']]) {
          await expect(page.getByTestId(`planner-overlap-${id}`)).toHaveAttribute(
            'aria-label',
            `Lukas Hofer gleichzeitig in WO-2026-${other}`,
          )
        }
        const jump = page.getByTestId('planner-overlap-notice').getByRole('button', { name: P.overlap.show })
        expect((await visibleBox(jump)).height).toBeGreaterThanOrEqual(width === 375 ? 44 : 28)
        await expectNoPageOverflow(page)
        await testInfo.attach(`aut-2068-${mode}-overlap-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(problems).toEqual([])
        if (mode === 'week' && width === 1280) {
          await test.step('AUT-2068 jump opens the day of the first overlap', async () => {
            await jump.click()

            await expect(page.getByTestId('planner-overlap-0012')).toBeVisible()
            await expect(page).toHaveURL(new RegExp(`date=${monday}`))
            await testInfo.attach('aut-2068-overlap-jump-day', { body: await page.screenshot(), contentType: 'image/png' })
            expect(problems).toEqual([])
          })
        }
      })
    }
  }

  for (const width of [1280, 375]) {
    test(`AUT-1405: WHEN the resources hold only mechanics THEN the planner mechanic list shows only them (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      await openLayout(page, 'day', [])
      // Registered last, so it wins over the empty list of setupPlannerRoutes.
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            mechanics: [createMockEmployee({ id: 'mech-1', name: 'Florian Brandl' })],
            bays: [mockBay],
          }),
        }),
      )
      await page.reload()
      await page.getByRole('button', { name: P.page.createOrder }).first().click()
      await page.getByRole('dialog').getByRole('combobox').nth(1).click()
      await expect(page.getByRole('option', { name: 'Florian Brandl' })).toBeVisible()
      await expect(page.getByRole('option')).toHaveCount(2)
      await testInfo.attach(`workshop-planner-mechanics-only-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  const awayEntry = { employeeId: 'emp-away', name: 'Florian Brandl', startOn: monday, endOn: tuesday, leaveId: 'leave-1' }
  const awayBookings = [
    { ...layoutBooking('0021', monday, '05:30', '07:00'), mechanicId: 'emp-away', mechanicName: 'Florian Brandl' },
    { ...layoutBooking('0022', tuesday, '05:30', '07:00'), mechanicId: 'emp-away', mechanicName: 'Florian Brandl' },
    { ...layoutBooking('0023', monday, '08:00', '09:00'), mechanicId: 'emp-present', mechanicName: 'Present' },
  ]

  const tyreSet = {
    id: 'set-qa',
    label: 'Winter QA',
    season: 'WINTER' as const,
    locationCode: 'QA1130R-R02',
    binLabel: 'QA1130R-R02-B1',
    worstStatus: 'URGENT' as const,
  }

  for (const mode of ['day', 'week'] as const) {
    for (const width of [1280, 375]) {
      test(`AUT-2067: ${mode} view marks orders of an absent mechanic at ${width}px`, async ({ page }, testInfo) => {
        const problems = watchForErrors(page)
        await mockShellRoutes(page)
        await page.setViewportSize({ width, height: 812 })
        await openLayout(page, mode, mode === 'day' ? awayBookings.filter((b) => b.orderId !== '0022') : awayBookings, [awayEntry])

        await expect(page.getByTestId(`planner-away-${monday}`)).toContainText('Florian Brandl')
        await expect(page.getByTestId('planner-away-filter')).toContainText(mode === 'day' ? '1' : '2')
        await expect(page.getByTestId('planner-booking-0021')).toContainText(P.grid.mechanicAway)
        await expect(page.getByTestId('planner-booking-0023')).not.toContainText(P.grid.mechanicAway)
        await expectNoPageOverflow(page)
        expect(problems, 'console, page and network errors').toEqual([])
        await testInfo.attach(`aut-2067-${mode}-away-marked-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  }

  for (const mode of ['day', 'week'] as const) {
    test(`AUT-4138: WHEN the affected filter is on THEN ${mode} view keeps other orders visible but faded`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockShellRoutes(page)
      await page.setViewportSize({ width: 375, height: 812 })
      await openLayout(page, mode, awayBookings, [awayEntry])
      await page.getByTestId('planner-away-filter').click()

      const affected = page.getByTestId('planner-booking-0021')
      const other = page.getByTestId('planner-booking-0023')
      await expect(affected).toHaveAttribute('data-affected-focus', 'affected')
      await expect(affected).toHaveCSS('border-left-width', '8px')
      await expect(other).toBeVisible()
      await expect(other).toHaveCSS('opacity', '0.7')
      await expect(other).toHaveCSS('border-left-style', 'dashed')
      await affected.scrollIntoViewIfNeeded()
      expect(problems, 'console, page and network errors').toEqual([])
      await testInfo.attach(`aut-4138-${mode}-affected-highlight-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-4138: WHEN the affected filter is on THEN mechanic rows still show the present mechanic as booked', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await openLayout(page, 'week', awayBookings, [awayEntry])
    await page.getByTestId('planner-away-filter').click()
    await page.getByRole('radio', { name: 'Mechaniker', exact: true }).click()

    const cell = page.getByTestId(`planner-mechanic-cell-emp-present__${monday}`)
    await expect(cell.getByTestId('planner-booking-0023')).toHaveAttribute('data-affected-focus', 'other')
    await expect(page.getByTestId(`planner-mechanic-hours-emp-present__${monday}`)).toBeVisible()
    await cell.scrollIntoViewIfNeeded()
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('aut-4138-mechanic-rows-affected-highlight-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const mode of ['day', 'week'] as const) {
    test(`AUT-2067: ${mode} card with a tyre chip still shows the absence text`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await openLayout(page, mode, [{ ...awayBookings[0]!, tyreSets: [tyreSet] }], [awayEntry])
      const card = page.getByTestId('planner-booking-0021')
      await expect(card).toContainText(P.grid.mechanicAway)
      await expect(page.getByTestId('planner-tyre-chip-0021')).toBeVisible()
      const plate = await visibleBox(card.getByText('W-0021A', { exact: true }))
      const box = await visibleBox(card)
      expect(plate.height).toBeGreaterThan(8)
      expect(plate.y + plate.height).toBeLessThanOrEqual(box.y + box.height + 0.5)
      const [cardBox, markerBox] = await Promise.all([
        visibleBox(card),
        visibleBox(card.getByText(P.grid.mechanicAway, { exact: true })),
      ])
      expect(markerBox.y + markerBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height + 0.5)
      await testInfo.attach(`aut-2067-${mode}-away-tyre-chip-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const width of [1280, 375]) {
    test(`AUT-2526: WHEN a booking has two tyre sets THEN the chip has an icon and explains the extra set at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const summerSet = { ...tyreSet, id: 'set-summer', label: 'Sommer QA', season: 'SUMMER' as const, worstStatus: 'OK' as const }
      await openLayout(page, 'day', [{ ...layoutBooking('0075', monday, '05:30', '07:00'), tyreSets: [tyreSet, summerSet] }])

      const chip = page.getByTestId('planner-tyre-chip-0075')
      await chip.scrollIntoViewIfNeeded()
      // scrollIntoView can leave the card under the sticky bay column: scroll the grid back so the icon is uncovered.
      await chip.evaluate((el) => {
        let scroller = el.parentElement
        while (scroller && scroller.scrollWidth <= scroller.clientWidth) scroller = scroller.parentElement
        scroller?.scrollBy({ left: -240 })
      })
      const icon = chip.locator('svg')
      await expect(icon).toBeVisible()
      const iconIsOnTop = await icon.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return top !== null && el.closest('[data-testid^="planner-tyre-chip-"]')?.contains(top) === true
      })
      expect(iconIsOnTop, 'the tyre icon is not covered by the sticky bay column').toBe(true)
      await expect(chip).toHaveAttribute('title', /\+1 weiterer Satz/)
      await expect(chip).toHaveAttribute('aria-label', /\+1 weiterer Satz/)
      await testInfo.attach(`aut-2526-tyre-chip-two-sets-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const mode of ['day', 'week'] as const) {
    for (const widths of [[1280], [375, 390]] as const) {
      test(`AUT-1124: ${mode} block shows the stored set shelf and Dringend at ${widths.join(' and ')}px`, async ({ page }, testInfo) => {
        for (const width of widths) {
          await test.step(`AUT-1124 ${mode} tyre chip shelf and Dringend at ${width}px`, async () => {
            await page.setViewportSize({ width, height: 812 })
            await openLayout(page, mode, [
              { ...layoutBooking('0075', monday, '05:30', '07:00'), tyreSets: [tyreSet] },
              layoutBooking('0076', tuesday, '05:30', '07:00'),
            ])

            const chip = page.getByTestId('planner-tyre-chip-0075')
            await chip.scrollIntoViewIfNeeded()
            await expect(chip).toContainText('QA1130R-R02 · QA1130R-R02-B1')
            await expect(chip).toContainText('Dringend')
            const shelf = chip.getByText('QA1130R-R02 · QA1130R-R02-B1', { exact: true })
            await expect(shelf).toBeInViewport()
            expect(await shelf.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
            const [chipBox, cardBox] = await Promise.all([
              visibleBox(chip),
              visibleBox(page.getByTestId('planner-booking-0075')),
            ])
            expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5)
            expect(chipBox.y + chipBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height + 0.5)
            await expect(page.getByTestId('planner-tyre-chip-0076')).toHaveCount(0)
            await expectNoPageOverflow(page)
            await testInfo.attach(`aut-1124-${mode}-tyre-chip-urgent-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
          })
        }
      })
    }
  }

  for (const width of [1280, 375]) {
    test(`AUT-1117: a 90-minute week card fills its cell at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const short = layoutBooking('0074', monday, '05:30', '07:00')
      await openLayout(page, 'week', [overlapping[1]!, short])

      const cell = page.getByTestId(`planner-week-slot-${secondBay.id}__${monday}`)
      const card = cell.getByTestId('planner-booking-0074')
      await card.scrollIntoViewIfNeeded()
      const box = await visibleBox(card)
      const next = await visibleBox(cell.getByTestId('planner-booking-0011'))
      const contentWidth = await cell.evaluate((el) => {
        const { paddingLeft, paddingRight } = getComputedStyle(el)
        return el.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)
      })
      expect(Math.abs(box.width - contentWidth)).toBeLessThan(1)
      expect(box.y + box.height).toBeLessThanOrEqual(next.y)
      for (const value of ['WO-2026-0074', 'W-0074A', '07:30–09:00']) {
        const label = card.getByText(value, { exact: true })
        await expect(label).toBeInViewport()
        expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      }
      await expectNoPageOverflow(page)
      await testInfo.attach(`aut-1117-week-short-order-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`AUT-1117: the week overflow chip opens the chosen day at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const bookings = [
        layoutBooking('0071', tuesday, '05:30', '07:00'),
        layoutBooking('0072', tuesday, '06:00', '07:30'),
        layoutBooking('0073', tuesday, '06:30', '08:00'),
      ]
      await openLayout(page, 'week', bookings)

      const chip = page.getByRole('button', { name: /^1 weiteren Auftrag am .* anzeigen$/ })
      await expect(chip).toHaveText('+1')
      await expect(page.getByTestId('planner-booking-0073')).toHaveCount(0)
      await chip.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-1117-week-overflow-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await chip.focus()
      await chip.press('Enter')

      await expect(page.getByRole('radio', { name: P.viewMode.day })).toBeChecked()
      await expect(page.getByTestId(`planner-slot-${secondBay.id}__${tuesday}T05:30:00.000Z`)).toBeVisible()
      const lastCard = page.getByTestId('planner-booking-0073')
      await lastCard.scrollIntoViewIfNeeded()
      await expect(lastCard).toBeInViewport()
      await testInfo.attach(`aut-1117-day-from-overflow-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2083: WHEN the week opens on a tablet THEN all seven days list without sideways scroll', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 768, height: 1024 })
    await openLayout(page, 'week', overlapping)
    const compact = page.getByTestId('planner-week-compact')
    await expect(compact).toBeVisible()
    await expect(compact.getByRole('heading')).toHaveCount(7)
    await expect(compact.getByTestId('planner-booking-0003')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(768)
    expect(errors).toEqual([])
    await testInfo.attach('aut-2083-week-compact-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2083: WHEN the 1024px week grid scrolls sideways and down THEN bay names and the day header stay on top', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 1024, height: 700 })
    const bays = [mockBay, secondBay, ...[3, 4, 5, 6, 7].map((n) => createMockBay({ id: `bay-planner-00${n}`, name: `Planner Bay 0${n}`, sortOrder: n }))]
    await setupPlannerRoutes(page, { ...mockPlanner, bays, bookings: overlapping, employeesAway: [] })
    await page.addInitScript(() => {
      window.localStorage.setItem('workshop-planner-view', 'week')
      window.localStorage.setItem('acp:sidebar-collapsed', 'true')
    })
    await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${monday}`)

    const scroller = page.locator('div.overflow-x-auto').filter({ hasText: P.grid.bay }).first()
    const label = scroller.getByText('Planner Bay 02', { exact: true })
    const header = scroller.getByText(P.grid.bay, { exact: true })
    await expect(label).toBeVisible()
    await scroller.evaluate((el) => {
      el.scrollLeft = 300
      el.scrollTop = 40
    })
    await scroller.scrollIntoViewIfNeeded()
    const metrics = await scroller.evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }))
    expect(metrics.left).toBeGreaterThan(0)
    expect(metrics.top).toBeGreaterThan(0)

    const host = (await scroller.boundingBox())!
    const topmost = (locator: Locator) => locator.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return !!hit && el.contains(hit)
    })
    const labelBox = (await label.boundingBox())!
    expect(Math.abs(labelBox.x - host.x)).toBeLessThan(4)
    expect(await topmost(label)).toBe(true)
    const dayHeader = scroller.getByText(/^Fr.*21\. Aug/)
    const headerBox = (await dayHeader.boundingBox())!
    expect(Math.abs(headerBox.y - host.y)).toBeLessThan(4)
    expect(await topmost(dayHeader)).toBe(true)
    expect(await topmost(header)).toBe(true)
    expect(errors).toEqual([])
    await testInfo.attach('aut-2083-week-pinned-scrolled-de-1024', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of [375, 768]) {
    test(`AUT-2083: WHEN the page scrolls the day grid under the top bar at ${width}px THEN the sidebar toggle stays tappable`, async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page)
      await page.setViewportSize({ width, height: 600 })
      const bays = [mockBay, secondBay, ...[3, 4, 5, 6, 7].map((n) => createMockBay({ id: `bay-planner-00${n}`, name: `Planner Bay 0${n}`, sortOrder: n }))]
      await setupPlannerRoutes(page, { ...mockPlanner, bays, bookings: overlapping, employeesAway: [] })
      await page.addInitScript(() => {
        window.localStorage.setItem('workshop-planner-view', 'day')
        window.localStorage.setItem('acp:sidebar-collapsed', 'true')
      })
      await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${monday}`)
      const grid = page.getByTestId('planner-grid-scroll')
      await expect(grid).toBeVisible()
      const toggle = page.locator('[data-slot="sidebar-trigger"]').first()
      await expect(toggle).toBeVisible()
      const topBar = toggle.locator('xpath=ancestor::header[1]')

      await grid.evaluate((el) => window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top + 120))
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100)

      const [gridBox, barBox, toggleBox, labelBox] = await Promise.all([
        grid.boundingBox(),
        topBar.boundingBox(),
        toggle.boundingBox(),
        grid.getByText('Planner Bay 03', { exact: true }).boundingBox(),
      ])
      // Precondition: the grid really sits under the top bar, with its bay column beneath the toggle.
      expect(gridBox!.y).toBeLessThan(barBox!.y + barBox!.height)
      expect(gridBox!.y + gridBox!.height).toBeGreaterThan(barBox!.y + barBox!.height)
      const toggleCentre = toggleBox!.x + toggleBox!.width / 2
      expect(labelBox!.x).toBeLessThanOrEqual(toggleCentre)
      expect(labelBox!.x + labelBox!.width + 24).toBeGreaterThan(toggleCentre)

      const hitsToggle = await toggle.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return !!hit && el.contains(hit)
      })
      expect(hitsToggle).toBe(true)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-2083-day-topbar-over-grid-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2080: WHEN the planner pages to another week and switches the view THEN the URL, Back and reload keep both', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await openLayout(page, 'day', [layoutBooking('0003', '2026-08-25', '05:30', '08:30')])

    await page.getByRole('radio', { name: P.viewMode.week }).click()
    await expect(page).toHaveURL(/view=week/)
    await page.getByRole('button', { name: P.page.next }).click()
    await expect(page).toHaveURL(/date=2026-08-24/)
    await expect(page).toHaveURL(/view=week/)

    await page.reload()
    await expect(page).toHaveURL(/date=2026-08-24/)
    await expect(page.getByRole('radio', { name: P.viewMode.week })).toBeChecked()
    await testInfo.attach('aut-2080-week-paged-after-reload-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    expect(errors).toEqual([])

    await page.getByTestId('planner-booking-0003').click()
    await page.getByTestId('planner-peek-open-0003').click()
    await expect(page).toHaveURL(/\/workshop\/orders\/0003/)
    await page.goBack()
    await expect(page).toHaveURL(/date=2026-08-24/)
    await expect(page.getByRole('radio', { name: P.viewMode.week })).toBeChecked()
    await testInfo.attach('aut-2080-week-paged-after-back-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const mode of ['day', 'week'] as const) {
    test(`AUT-1117: dragging the second ${mode} card reschedules to the target slot`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 812 })
      const orderPath = '/api/workshop/orders/0011'
      const bookings = overlapping.map((booking) => ({ ...booking }))
      await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
        if (route.request().method() === 'PATCH') {
          Object.assign(bookings[1]!, route.request().postDataJSON())
        }
        await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
      })
      await openLayout(page, mode, bookings)
      const card = page.getByTestId('planner-booking-0011')
      const target = page.getByTestId(mode === 'day'
        ? `planner-slot-${BAY_ID}__${monday}T05:30:00.000Z`
        : `planner-week-slot-${BAY_ID}__${tuesday}`)
      const [sourceBox, targetBox] = await Promise.all([visibleBox(card), visibleBox(target)])

      const patch = page.waitForRequest((request) =>
        new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
      )
      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
      await page.mouse.down()
      await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 })
      await page.mouse.up()

      expect((await patch).postDataJSON()).toMatchObject({
        bayId: BAY_ID,
        scheduledStartAt: mode === 'day' ? `${monday}T05:30:00.000Z` : `${tuesday}T06:00:00.000Z`,
        scheduledEndAt: mode === 'day' ? `${monday}T07:00:00.000Z` : `${tuesday}T07:30:00.000Z`,
      })
      const destination = mode === 'day' ? page.locator('div.relative').filter({ has: target }) : target
      await expect(destination.getByTestId('planner-booking-0011')).toBeVisible()
      await expect(card).toHaveCount(1)
      await testInfo.attach(`aut-1117-${mode}-rescheduled-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2066: WHEN a booking is dragged THEN a toast names the new slot and Undo restores bay, start and end', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const orderPath = '/api/workshop/orders/0011'
    const bookings = overlapping.map((booking) => ({ ...booking }))
    const consoleErrors = collectBrowserErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
      if (route.request().method() === 'PATCH') Object.assign(bookings[1]!, route.request().postDataJSON())
      await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
    })
    await openLayout(page, 'day', bookings)
    const card = page.getByTestId('planner-booking-0011')
    const target = page.getByTestId(`planner-slot-${BAY_ID}__${monday}T05:30:00.000Z`)
    const [sourceBox, targetBox] = await Promise.all([visibleBox(card), visibleBox(target)])

    const move = page.waitForRequest((request) =>
      new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
    )
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 })
    await page.mouse.up()
    expect((await move).postDataJSON()).toMatchObject({ bayId: BAY_ID, scheduledStartAt: `${monday}T05:30:00.000Z` })

    const toastText = page.getByText(/WO-2026-0011 verschoben:/)
    await expect(toastText).toBeVisible()
    await expect(toastText).toContainText(mockBay.name)
    await testInfo.attach('aut-2066-move-toast-with-undo-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    const undo = page.waitForRequest((request) =>
      new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
    )
    await page.getByRole('button', { name: P.page.undo }).click()
    expect((await undo).postDataJSON()).toEqual({
      bayId: secondBay.id,
      scheduledStartAt: `${monday}T06:00:00.000Z`,
      scheduledEndAt: `${monday}T07:30:00.000Z`,
      expectedBayId: BAY_ID,
      expectedScheduledStartAt: `${monday}T05:30:00.000Z`,
      expectedScheduledEndAt: `${monday}T07:00:00.000Z`,
      // AUT-4622: undo also puts the bring time back; this booking had none of its own.
      restoreBringAt: null,
      restoreBringManual: false,
      customerWaits: false,
      keyDrop: false,
    })
    await expect(page.getByText(P.page.rescheduleUndone)).toBeVisible()
    expect(consoleErrors).toEqual([])
    await testInfo.attach('aut-2066-move-undone-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2074: WHEN an intake booking is dragged THEN it moves like a scheduled one and a running card explains why it stays', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const orderPath = '/api/workshop/orders/0011'
    const bookings = [
      { ...layoutBooking('0011', monday, '06:00', '07:30'), status: 'INTAKE' as const },
      { ...layoutBooking('0012', monday, '09:00', '10:00'), status: 'IN_PROGRESS' as const },
    ]
    const consoleErrors = collectBrowserErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
      if (route.request().method() === 'PATCH') Object.assign(bookings[0]!, route.request().postDataJSON())
      await route.fulfill({ json: { id: '0011', status: 'INTAKE' } })
    })
    await openLayout(page, 'day', bookings)
    const card = page.getByTestId('planner-booking-0011')
    const target = page.getByTestId(`planner-slot-${BAY_ID}__${monday}T05:30:00.000Z`)
    const [sourceBox, targetBox] = await Promise.all([visibleBox(card), visibleBox(target)])

    const patch = page.waitForRequest((request) =>
      new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
    )
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 })
    await page.mouse.up()
    expect((await patch).postDataJSON()).toMatchObject({ bayId: BAY_ID, scheduledStartAt: `${monday}T05:30:00.000Z` })
    const toastText = page.getByText(/WO-2026-0011 verschoben:/)
    await expect(toastText).toBeVisible()
    await expect(toastText).toContainText(mockBay.name)
    await testInfo.attach('aut-2074-intake-moved-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    const locked = page.getByTestId('planner-booking-0012')
    const lockedBox = await visibleBox(locked)
    await page.mouse.move(lockedBox.x + lockedBox.width / 2, lockedBox.y + lockedBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 8 })
    await page.mouse.up()
    await expect(page.getByText(P.grid.lockedRunning)).toBeVisible()
    expect(consoleErrors).toEqual([])
    await testInfo.attach('aut-2074-running-locked-reason-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2074: WHEN a running card is pressed on a phone THEN the reason shows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const running = { ...layoutBooking('0012', monday, '09:00', '10:00'), status: 'IN_PROGRESS' as const }
    await openLayout(page, 'day', [running])
    await page.getByTestId('planner-booking-0012').click()
    // Wait until sonner has mounted and faded in the toast, so the screenshot really shows it.
    const reasonToast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: P.grid.lockedRunning })
    await expect(reasonToast).toBeVisible()
    await expect(reasonToast).toHaveCSS('opacity', '1')
    await testInfo.attach('aut-2074-running-locked-reason-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2084: WHEN a booking is moved with the keyboard THEN ArrowUp moves it to the neighbouring bay and the German live region names order, bay and time without ids', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const orderPath = '/api/workshop/orders/0011'
    const bookings = overlapping.map((booking) => ({ ...booking }))
    const consoleErrors = collectBrowserErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
      if (route.request().method() === 'PATCH') Object.assign(bookings[1]!, route.request().postDataJSON())
      await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
    })
    await openLayout(page, 'day', bookings)
    const card = page.getByTestId('planner-booking-0011')
    await card.focus()
    await page.keyboard.press('Space')
    const liveRegion = page.locator('[aria-live]')
    await expect(liveRegion.filter({ hasText: /WO-2026-0011 befindet sich über Planner Bay/ })).toHaveCount(1)
    const move = page.waitForRequest((request) =>
      new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
    )
    // One ArrowUp = the neighbouring bay (Planner Bay 01), not a pixel step.
    await page.keyboard.press('ArrowUp')
    await expect(liveRegion.filter({ hasText: /WO-2026-0011 befindet sich über Planner Bay 01/ })).toHaveCount(1)
    await page.keyboard.press('Space')
    const body = (await move).postDataJSON()
    expect(body).toEqual({
      bayId: BAY_ID,
      scheduledStartAt: `${monday}T05:30:00.000Z`,
      scheduledEndAt: `${monday}T07:00:00.000Z`,
      expectedBayId: secondBay.id,
      expectedScheduledStartAt: `${monday}T06:00:00.000Z`,
      expectedScheduledEndAt: `${monday}T07:30:00.000Z`,
    })

    const texts = (await liveRegion.allInnerTexts()).join(' ')
    expect(texts).toContain('WO-2026-0011 abgelegt auf Planner Bay 01, Mo., 17. Aug. 2026 07:30.')
    expect(texts).not.toMatch(/Draggable|droppable|planner-(week-)?slot|[0-9a-f]{8}-[0-9a-f]{4}/)
    await expect(page.getByText(/WO-2026-0011 verschoben:/)).toBeVisible()
    expect(consoleErrors).toEqual([])
    await testInfo.attach('aut-2084-keyboard-move-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of [375, 1280]) {
    test(`AUT-2073: WHEN a planned booking is extended by 1 h THEN the end moves and the start stays at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const orderPath = '/api/workshop/orders/0011'
      const bookings = overlapping.map((booking) => ({ ...booking }))
      const consoleErrors = collectBrowserErrors(page)
      await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
        if (route.request().method() === 'PATCH') Object.assign(bookings[1]!, route.request().postDataJSON())
        await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
      })
      await openLayout(page, 'day', bookings)

      await page.getByTestId('planner-extend-0011').click()
      await expect(page.getByRole('menuitem', { name: /bis betriebsschluss/i })).toBeVisible()
      await testInfo.attach(`aut-2073-extend-menu-open-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      const patch = page.waitForRequest((request) =>
        new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
      )
      await page.getByRole('menuitem', { name: '+1 Std' }).click()

      expect((await patch).postDataJSON()).toEqual({
        bayId: secondBay.id,
        scheduledStartAt: `${monday}T06:00:00.000Z`,
        scheduledEndAt: `${monday}T08:30:00.000Z`,
        expectedBayId: secondBay.id,
        expectedScheduledStartAt: `${monday}T06:00:00.000Z`,
        expectedScheduledEndAt: `${monday}T07:30:00.000Z`,
      })
      await expect(page.getByTestId('planner-booking-0011')).toContainText('WO-2026-0011')
      expect(consoleErrors).toEqual([])
      await testInfo.attach(`aut-2073-extend-plus-1h-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2073: WHEN a running order is extended THEN only the end changes, and a 409 shows an error toast', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const orderPath = '/api/workshop/orders/0011'
    const running = { ...layoutBooking('0011', monday, '06:00', '07:30'), status: 'IN_PROGRESS' as const }
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
      await route.fulfill({ status: 409, json: { statusCode: 409, message: 'Bay is already occupied by WO-2026-0012' } })
    })
    const consoleErrors = collectBrowserErrors(page)
    await openLayout(page, 'day', [running])

    const patch = page.waitForRequest((request) =>
      new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
    )
    await page.getByTestId('planner-extend-0011').click()
    await page.getByRole('menuitem', { name: '+30 Min' }).click()

    expect((await patch).postDataJSON()).toMatchObject({
      scheduledStartAt: `${monday}T06:00:00.000Z`,
      scheduledEndAt: `${monday}T08:00:00.000Z`,
    })
    await expect(page.getByText(P.page.rescheduleFailed).or(page.getByText(/already occupied/i)).first()).toBeInViewport({ ratio: 1 })
    // Only the intentionally mocked 409 may fail.
    expect(consoleErrors.filter((error) => !error.startsWith('409 '))).toEqual([])
    await testInfo.attach('aut-2073-running-extend-conflict-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2410: WHEN a running order is extended by 1 day THEN the end moves to the next day at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const orderPath = '/api/workshop/orders/0011'
    const running = { ...layoutBooking('0011', monday, '06:00', '07:30'), status: 'IN_PROGRESS' as const }
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), (route) =>
      route.fulfill({ json: { id: '0011', status: 'IN_PROGRESS' } }),
    )
    const consoleErrors = collectBrowserErrors(page)
    await openLayout(page, 'day', [running])

    await page.getByTestId('planner-extend-0011').click()
    await expect(page.getByRole('menuitem', { name: '+1 Tag' })).toBeVisible()
    await testInfo.attach('aut-2410-extend-plus-day-menu-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    const patch = page.waitForRequest((request) =>
      new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
    )
    await page.getByRole('menuitem', { name: '+1 Tag' }).click()

    expect((await patch).postDataJSON()).toMatchObject({
      scheduledStartAt: `${monday}T06:00:00.000Z`,
      scheduledEndAt: new Date(Date.parse(`${monday}T07:30:00.000Z`) + 24 * 3_600_000).toISOString(),
    })
    const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: /verschoben/i })
    await expect(toast).toContainText(`${new Date(Date.parse(`${monday}T07:30:00.000Z`) + 24 * 3_600_000).getUTCDate()}. Aug`)
    // Sonner fades and slides the toast in: wait until it is fully opaque and nothing covers it.
    await expect
      .poll(() =>
        toast.evaluate((el) => {
          const box = el.getBoundingClientRect()
          const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          return getComputedStyle(el).opacity === '1' && !!top && el.contains(top)
        }),
      )
      .toBe(true)
    expect(consoleErrors).toEqual([])
    await testInfo.attach('aut-2410-extend-plus-day-done-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2073: WHEN a booking is already open until closing THEN the until-closing option is hidden', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const consoleErrors = collectBrowserErrors(page)
    await openLayout(page, 'day', [layoutBooking('0011', monday, '13:00', '15:00')])

    await page.getByTestId('planner-extend-0011').click()
    await expect(page.getByRole('menuitem', { name: '+1 Std' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /bis betriebsschluss/i })).toHaveCount(0)
    expect(consoleErrors).toEqual([])
    await testInfo.attach('aut-2073-extend-menu-at-close-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  async function recordPatches(page: Page) {
    const bodies: Array<Record<string, unknown>> = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/0011'), async (route) => {
      if (route.request().method() === 'PATCH') bodies.push(route.request().postDataJSON())
      await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
    })
    return bodies
  }

  test('AUT-4140: WHEN a booking is extended into the mechanic\'s next order or past closing THEN the planner asks first at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const consoleErrors = collectBrowserErrors(page)
    const patches = await recordPatches(page)
    const lukas = { mechanicId: 'mech-1', mechanicName: 'Lukas' }
    await openLayout(page, 'day', [
      { ...layoutBooking('0011', monday, '06:00', '07:30'), ...lukas },
      { ...layoutBooking('0012', monday, '07:45', '09:00'), ...lukas, bayId: BAY_ID },
      layoutBooking('0013', monday, '13:00', '14:30'),
    ])

    await page.getByTestId('planner-extend-0011').click()
    await page.getByRole('menuitem', { name: '+30 Min' }).click()
    const mechanicDialog = page.getByTestId('planner-move-mechanic-dialog')
    await expect(mechanicDialog).toContainText('WO-2026-0012')
    expect(patches).toEqual([])
    await testInfo.attach('aut-4140-extend-into-next-order-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await mechanicDialog.getByRole('button', { name: 'Trotzdem ändern' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({ scheduledEndAt: `${monday}T08:00:00.000Z` })

    await page.getByTestId('planner-extend-0013').click()
    await page.getByRole('menuitem', { name: '+1 Std' }).click()
    const hoursDialog = page.getByTestId('planner-outside-hours-dialog')
    await expect(hoursDialog).toContainText('07:30–17:00')
    await testInfo.attach('aut-4140-extend-past-close-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await hoursDialog.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(hoursDialog).toBeHidden()
    expect(patches).toHaveLength(1)
    expect(consoleErrors).toEqual([])
  })

  test('AUT-4140: WHEN a booking is shortened by 30 minutes THEN the end moves back and a missed pickup is named at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const consoleErrors = collectBrowserErrors(page)
    const patches = await recordPatches(page)
    // Pickup promised for 08:30 local, the shortened end is still 09:00 local.
    await openLayout(page, 'day', [
      { ...layoutBooking('0011', monday, '06:00', '07:30'), pickupPromisedAt: `${monday}T06:30:00.000Z` },
    ])

    await page.getByTestId('planner-extend-0011').click()
    await page.getByRole('menuitem', { name: '−30 Min' }).click()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({
      scheduledStartAt: `${monday}T06:00:00.000Z`,
      scheduledEndAt: `${monday}T07:00:00.000Z`,
    })
    const hint = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: 'Ende liegt nach der zugesagten Abholung' })
    await expect(hint).toContainText('17.08.2026, 08:30')
    // Sonner fades the toast in: wait until it is fully opaque before the screenshot.
    await expect.poll(() => hint.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
    expect(consoleErrors).toEqual([])
    await testInfo.attach('aut-4140-shorten-pickup-hint-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-4140: WHEN "Ende wählen" is opened THEN date and time of the end can be typed at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const consoleErrors = collectBrowserErrors(page)
    await openLayout(page, 'day', [layoutBooking('0011', monday, '06:00', '07:30')])

    await page.getByTestId('planner-extend-0011').click()
    await page.getByRole('menuitem', { name: 'Ende wählen' }).click()

    await expect(page.getByTestId('planner-end-dialog')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ende speichern' })).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toHaveText('Neues Ende wählen')
    expect(consoleErrors).toEqual([])
    await testInfo.attach('aut-4140-choose-end-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-4140: WHEN the right edge of a card is dragged on desktop THEN the end snaps to the dropped time', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const consoleErrors = collectBrowserErrors(page)
    const patches = await recordPatches(page)
    // Ends at 09:00 local, inside the 08:30 slot column.
    await openLayout(page, 'day', [layoutBooking('0011', monday, '06:00', '07:00')])

    const handle = page.getByTestId('planner-resize-0011')
    await handle.click()
    const from = (await handle.boundingBox())!
    // The left edge of the slot column starting 08:30Z (10:30 local) is the new end.
    const slot = (await page.getByTestId(`planner-slot-${secondBay.id}__${monday}T08:30:00.000Z`).boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(slot.x + 2, from.y + from.height / 2, { steps: 5 })
    await expect(handle).toContainText('bis 10:30')
    await page.mouse.up()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({
      scheduledStartAt: `${monday}T06:00:00.000Z`,
      scheduledEndAt: `${monday}T08:30:00.000Z`,
    })
    await expect(page.getByText(/WO-2026-0011 verschoben:/)).toBeVisible()
    expect(consoleErrors).toEqual([])
    await testInfo.attach('aut-4140-edge-drag-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2061: WHEN a week card is dropped on the closed Sunday THEN nothing moves and the closed-day hint shows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const orderPath = '/api/workshop/orders/0011'
    let patchCount = 0
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    const networkErrors: string[] = []
    // Resource-load console lines are covered by the workshop response check below; unrelated unmocked shell calls (me/sites, saved-views) have no backend in this suite.
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        consoleErrors.push(message.text())
      }
    })
    page.on('response', (response) => {
      if (response.status() >= 400 && new URL(response.url()).pathname.startsWith('/api/workshop')) {
        networkErrors.push(`${response.status()} ${response.url()}`)
      }
    })
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
      if (route.request().method() === 'PATCH') patchCount += 1
      await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
    })
    await openLayout(page, 'week', overlapping.map((booking) => ({ ...booking })))
    const card = page.getByTestId('planner-booking-0011')
    const sunday = page.getByTestId(`planner-week-slot-${BAY_ID}__2026-08-23`)
    const [sourceBox, targetBox] = await Promise.all([visibleBox(card), visibleBox(sunday)])

    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 })
    // The drop goes to the cell the page has registered as hovered, which can lag behind the pointer: release only once Sunday is it.
    await expect(sunday).toHaveClass(/(^|\s)bg-muted(\s|$)/)
    await page.mouse.up()

    await expect(page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: /Werkstatt am .* geschlossen/ })).toBeVisible()
    expect(patchCount).toBe(0)
    await expect(sunday.getByTestId('planner-booking-0011')).toHaveCount(0)
    const origin = page.getByTestId(`planner-week-slot-${secondBay.id}__${monday}`)
    await expect(origin.getByTestId('planner-booking-0011')).toBeVisible()
    await expect(origin.getByTestId('planner-booking-0011')).toHaveCSS('opacity', '1')
    // The drag overlay renders a second copy of the card until its drop animation ends.
    await expect(page.getByTestId('planner-booking-0011')).toHaveCount(1)
    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(networkErrors).toEqual([])
    await testInfo.attach('aut-2061-week-drop-closed-sunday-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2065: WHEN a card is dragged onto an occupied bay window THEN the drag names the blocker and the rejected move names order and window', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const orderPath = '/api/workshop/orders/0065'
    const consoleErrors = collectBrowserErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
      await route.fulfill({
        status: 409,
        json: {
          statusCode: 409,
          message: 'Bay is already occupied by WO-2026-0001',
          code: 'WORKSHOP_BAY_OCCUPIED',
          orderNumber: 'WO-2026-0001',
          startAt: `${monday}T06:00:00.000Z`,
          endAt: `${monday}T08:00:00.000Z`,
        },
      })
    })
    await openLayout(page, 'week', [
      { ...layoutBooking('0001', monday, '06:00', '08:00'), orderNumber: 'WO-2026-0001' },
      layoutBooking('0065', tuesday, '06:00', '10:00'),
    ])
    const card = page.getByTestId('planner-booking-0065')
    const target = page.getByTestId(`planner-week-slot-${secondBay.id}__${monday}`)
    const [sourceBox, targetBox] = await Promise.all([visibleBox(card), visibleBox(target)])

    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 })
    const blocked = page.getByTestId('planner-drag-blocked')
    await expect(blocked).toHaveText('Belegt durch WO-2026-0001')
    await expect(blocked).toBeInViewport({ ratio: 1 })
    await testInfo.attach('aut-2065-drag-occupied-warning-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.mouse.up()

    const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: 'WO-2026-0001' })
    await expect(toast).toContainText('08:00–10:00')
    await expect(toast).toBeInViewport({ ratio: 1 })
    await expect(toast).toHaveCSS('opacity', '1')
    // The drag overlay copy of the card is gone once the drop animation ends.
    await expect(page.getByTestId('planner-booking-0065')).toHaveCount(1)
    await expect(toast).not.toContainText('already occupied')
    await expect(toast).not.toContainText(P.page.rescheduleFailed)
    // Only the intentionally mocked 409 may fail.
    expect(consoleErrors.filter((error) => !error.startsWith('409 '))).toEqual([])
    await testInfo.attach('aut-2065-reschedule-occupied-toast-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of [1280, 375]) {
    test(`AUT-2062: WHEN a booking is dragged onto a past week day THEN the cell is greyed, takes no drop and sends no PATCH at ${width}px`, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(new Date('2026-12-06T09:00:00.000Z'))
      await page.setViewportSize({ width, height: 812 })
      const orderPath = '/api/workshop/orders/0062'
      const consoleErrors = collectBrowserErrors(page)
      let patches = 0
      await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
        if (route.request().method() === 'PATCH') patches += 1
        await route.fulfill({ json: { id: '0062', status: 'SCHEDULED' } })
      })
      const sunday = '2026-12-06'
      // At 375px the week scrolls sideways: drag onto the adjacent past day so both ends stay on screen.
      const pastMonday = width === 375 ? '2026-12-05' : '2026-11-30'
      const booking = layoutBooking('0062', sunday, '13:00', '15:00')
      await setupPlannerRoutes(page, { ...mockPlanner, bays: [mockBay, secondBay], bookings: [booking] })
      await page.addInitScript(() => {
        window.localStorage.setItem('workshop-planner-view', 'week')
        window.localStorage.setItem('acp:sidebar-collapsed', 'true')
      })
      await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${sunday}`)

      const card = page.getByTestId('planner-booking-0062')
      const pastCell = page.getByTestId(`planner-week-slot-${secondBay.id}__${pastMonday}`)
      await expect(pastCell).toHaveAttribute('data-past', 'true')
      await expect(page.getByTestId(`planner-week-slot-${secondBay.id}__${sunday}`)).not.toHaveAttribute('data-past', 'true')
      await card.scrollIntoViewIfNeeded()
      const [sourceBox, targetBox] = await Promise.all([visibleBox(card), visibleBox(pastCell)])

      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
      await page.mouse.down()
      await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 })
      await page.mouse.up()

      await expect(card).toHaveCount(1)
      expect(patches).toBe(0)
      expect(consoleErrors).toEqual([])
      await testInfo.attach(`aut-2062-week-past-drop-blocked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2064: dragging to the last day column hits that slot without growing the scroll area', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const orderPath = '/api/workshop/orders/0011'
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), (route) =>
      route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } }),
    )
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await openLayout(page, 'day', overlapping.map((booking) => ({ ...booking })))
    const card = page.getByTestId('planner-booking-0011')
    const target = page.locator(`[data-testid^="planner-slot-${secondBay.id}__"]`).last()
    const targetId = (await target.getAttribute('data-testid'))!
    const targetStart = targetId.split('__')[1]!
    const scroller = target.locator('xpath=ancestor::div[contains(@class,"overflow-x-auto")][1]')
    const widthBefore = await scroller.evaluate((el) => el.scrollWidth)
    const [sourceBox, targetBox] = await Promise.all([visibleBox(card), visibleBox(target)])

    const patch = page.waitForRequest((request) =>
      new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
    )
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 25 })
    await expect(page.getByTestId('planner-drag-target')).toContainText(secondBay.name)
    expect(await scroller.evaluate((el) => el.scrollWidth)).toBe(widthBefore)
    await testInfo.attach('aut-2064-drag-target-time-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.mouse.up()
    // The last slot of the day ends after closing: AUT-2063 asks before saving.
    await page.getByTestId('planner-outside-hours-dialog').getByRole('button', { name: 'Trotzdem planen' }).click()

    expect((await patch).postDataJSON()).toMatchObject({ bayId: secondBay.id, scheduledStartAt: targetStart })
    expect(errors).toEqual([])
  })

  for (const confirm of [false, true]) {
    test(`AUT-2063: WHEN a 4 h booking is dropped so it ends after closing THEN a question appears before saving and ${confirm ? 'confirming sends the PATCH' : 'cancelling sends no PATCH'}`, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(new Date('2026-08-10T09:00:00.000Z'))
      await page.setViewportSize({ width: 1280, height: 812 })
      const orderPath = '/api/workshop/orders/0063'
      const consoleErrors = collectBrowserErrors(page)
      const patches: Array<Record<string, string>> = []
      await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
        if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON())
        await route.fulfill({ json: { id: '0063', status: 'SCHEDULED' } })
      })
      await openLayout(page, 'day', [layoutBooking('0063', monday, '05:30', '09:30')])
      const card = page.getByTestId('planner-booking-0063')
      const target = page.getByTestId(`planner-slot-${secondBay.id}__${monday}T14:30:00.000Z`)
      const [sourceBox, targetBox] = await Promise.all([visibleBox(card), visibleBox(target)])

      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
      await page.mouse.down()
      await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 25 })
      await page.mouse.up()

      const dialog = page.getByTestId('planner-outside-hours-dialog')
      await expect(dialog).toContainText('16:30–20:30')
      await expect(dialog).toContainText('07:30–17:00')
      expect(patches).toHaveLength(0)
      await testInfo.attach('aut-2063-outside-hours-question-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

      if (confirm) {
        await dialog.getByRole('button', { name: 'Trotzdem planen' }).click()
        await expect.poll(() => patches.length).toBe(1)
        expect(patches[0]).toMatchObject({
          bayId: secondBay.id,
          scheduledStartAt: `${monday}T14:30:00.000Z`,
          scheduledEndAt: `${monday}T18:30:00.000Z`,
        })
      } else {
        await dialog.getByRole('button', { name: 'Abbrechen' }).click()
        await expect(dialog).toHaveCount(0)
        expect(patches).toHaveLength(0)
        await expect(card).toHaveCount(1)
        await testInfo.attach('aut-2063-outside-hours-cancelled-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
      }
      expect(consoleErrors).toEqual([])
    })
  }

  test('AUT-4130: WHEN a booking gets a pickup time and a waiting customer THEN both are sent and the card shows the wait at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems: string[] = []
    page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`))
    page.on('response', (res) => res.status() >= 400 && problems.push(`http ${res.status()}: ${res.url()}`))
    const bookings: PlannerBooking[] = []
    await setupPlannerRoutes(page, { ...mockPlanner, bookings })

    let sent: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      sent = route.request().postDataJSON() as Record<string, unknown>
      bookings.push(
        createMockPlannerBooking({
          orderId: 'order-new',
          orderNumber: 'WO-2026-0200',
          bayId: BAY_ID,
          scheduledStartAt: sent.scheduledStartAt as string,
          scheduledEndAt: sent.scheduledEndAt as string,
          customerWaits: true,
          vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', plate: 'W-12345' },
        }),
      )
      await route.fulfill({ status: 201, json: { id: 'order-new', order_number: 'WO-2026-0200', status: 'SCHEDULED' } })
    })
    await page.route(new RegExp(`.*/api/workshop/orders/order-new(\\?.*)?$`), async (route) => {
      await route.fulfill({
        json: {
          id: 'order-new',
          order_number: 'WO-2026-0200',
          status: 'SCHEDULED',
          customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' },
          vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-12345' },
          pickup_promised_at: sent?.pickupPromisedAt,
          customer_waits: sent?.customerWaits,
          tasks: [],
        },
      })
    })

    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21&action=create')
    const dialog = page.getByRole('dialog')
    await dialog.getByPlaceholder(P.createSheet.searchPlaceholder).fill('W-12345')
    await page.getByText('2020 VW Golf').click()
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: mockBay.name }).click()
    await dialog.locator('#planner-start').fill('21.08.2026')
    await dialog.locator('#planner-start-time').fill('09:00')
    await dialog.getByRole('button', { name: '1,5 h', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '3 h', exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: P.createSheet.pickup.useEnd }).click()
    await dialog.getByRole('checkbox', { name: 'Kunde wartet' }).check()
    await dialog.getByTestId('planner-pickup').scrollIntoViewIfNeeded()
    await expectNoPageScroll(page)
    // Checked here: the order page opened after saving has requests that this test does not mock.
    expect(problems).toEqual([])
    await dialog.getByRole('button', { name: P.createSheet.createButton }).filter({ visible: true }).click()

    await expect(page.getByTestId('order-pickup-value')).toContainText('10:30')
    expect(sent).toMatchObject({
      scheduledEndAt: '2026-08-21T08:30:00.000Z',
      pickupPromisedAt: '2026-08-21T08:30:00.000Z',
      customerWaits: true,
    })
    await page.goBack()
    const mark = page.getByTestId('planner-waits-order-new')
    await expect(mark).toHaveText('Kunde wartet')
    await mark.scrollIntoViewIfNeeded()
    await testInfo.attach('planner-card-pickup-booking-waits-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Creates booking from empty day slot', { tag: ['@golden-workshop'] }, async ({ page }) => {
    const corePage = new AutoCorePage(page, P.page.title)
    await setupPlannerRoutes(page)

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'order-new',
            order_number: 'WO-2026-0200',
            status: 'SCHEDULED',
          }),
        })
        return
      }
      await route.fallback()
    })

    await page.route(new RegExp(`.*/api/workshop/orders/order-new(\\?.*)?$`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'order-new',
          order_number: 'WO-2026-0200',
          status: 'SCHEDULED',
          customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
          vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-12345' },
          tasks: [],
        }),
      })
    })

    await corePage.navigate('/workshop/planner?date=2026-08-21')
    await page.getByRole('button', { name: P.grid.bookSlot.replace('{{label}}', '09:30') }).click()
    await page.getByPlaceholder(P.createSheet.searchPlaceholder).fill('W-12345')
    await page.getByText('2020 VW Golf').click()
    await page.getByRole('button', { name: P.createSheet.createButton }).click()

    await expect(page.getByText(P.createSheet.toastScheduled)).toBeVisible()
    // The order page also repeats the number in its breadcrumb trail (AUT-475), so assert the heading.
    await expect(page.getByRole('heading', { name: 'WO-2026-0200' })).toBeVisible()
  })

  for (const width of [1280, 375]) {
    test(`AUT-2075: customer hit lists vehicles and one click selects one at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const corePage = new AutoCorePage(page, P.page.title)
      await setupPlannerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              vehicles: [],
              customers: [
                {
                  id: 'cust-1', first_name: 'Max', last_name: 'Mustermann', phone: '+43 664 1234567',
                  vehicles: [
                    { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-12345AB' },
                    { id: 'veh-2', make: 'Skoda', model: 'Octavia', year: 2018, plate: 'W-777X' },
                  ],
                },
              ],
            },
            meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
          }),
        }),
      )
      await corePage.navigate('/workshop/planner?date=2026-08-21')
      await page.getByRole('button', { name: P.grid.bookSlot.replace('{{label}}', '09:30') }).click()
      await page.locator('#planner-search').fill('Mustermann')

      const customerRow = page.getByTestId('planner-search-customer')
      await expect(customerRow).toContainText('Max Mustermann')
      await expect(customerRow).toContainText('+43 664 1234567')
      const golf = customerRow.getByRole('button', { name: /Golf/ })
      await expect(golf).toBeVisible()
      await expect(customerRow.getByRole('button', { name: /Octavia/ })).toBeVisible()
      expect((await golf.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      const octavia = customerRow.getByRole('button', { name: /Octavia/ })
      await expect(golf).toHaveAttribute('aria-pressed', 'false')
      await golf.click()
      await expect(page.getByTestId('planner-selected-vehicle')).toContainText('Golf')
      await expect(golf).toHaveCount(0)
      // AUT-2526: the hit list closes after the pick and reopens when the search text changes.
      await expect(page.getByTestId('planner-search-customer')).toHaveCount(0)
      await expect(octavia).toHaveCount(0)
      await testInfo.attach(`aut-2075-customer-vehicles-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const width of [1280, 375]) {
    test(`AUT-2526: company and phone-only customer hits show a name, never an empty title at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const corePage = new AutoCorePage(page, P.page.title)
      await setupPlannerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              vehicles: [],
              customers: [
                { id: 'cust-co', type: 'COMPANY', company_name: 'Muster GmbH', first_name: '', last_name: '', phone: '+43 1 5550001', vehicles: [] },
                { id: 'cust-ph', type: 'PRIVATE', first_name: '', last_name: '', phone: '+43 664 7770002', vehicles: [] },
                { id: 'cust-none', type: 'PRIVATE', first_name: '', last_name: '', phone: null, vehicles: [] },
              ],
            },
            meta: { total: 3, page: 1, limit: 20, totalPages: 1 },
          }),
        }),
      )
      await corePage.navigate('/workshop/planner?date=2026-08-21')
      await page.getByRole('button', { name: P.grid.bookSlot.replace('{{label}}', '09:30') }).click()
      await page.locator('#planner-search').fill('GmbH')

      const rows = page.getByTestId('planner-search-customer')
      await expect(rows).toHaveCount(3)
      await expect(rows.nth(0)).toContainText('Muster GmbH')
      await expect(rows.nth(1)).toContainText('+43 664 7770002')
      await expect(rows.nth(2).locator('p').first()).toHaveText(P.createSheet.customerUnnamed)
      for (const row of await rows.all()) {
        expect((await row.locator('p').first().innerText()).trim().length).toBeGreaterThan(0)
      }
      await testInfo.attach(`aut-2526-customer-hit-names-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const width of [1280, 375]) {
    test(`AUT-1767: vehicleId and reason prefill the create sheet at ${width}px`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockShellRoutes(page)
      await page.setViewportSize({ width, height: 812 })
      const corePage = new AutoCorePage(page, P.page.title)
      await setupPlannerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-gw'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'veh-gw',
            make: 'VW',
            model: 'Golf',
            year: 2020,
            plate: 'DEMO-GW-2Y',
            customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
          }),
        }),
      )
      await corePage.navigate('/workshop/planner?date=2026-08-21&action=create&vehicleId=veh-gw&reason=Gew%C3%A4hrleistungs-Check')
      const selected = page.getByTestId('planner-selected-vehicle')
      await expect(selected).toContainText('DEMO-GW-2Y')
      await expect(selected).toContainText('Max Mustermann')
      await expect(page.locator('#planner-issue')).toHaveValue('Gewährleistungs-Check')
      expect(problems).toEqual([])
      await testInfo.attach(`aut-1767-vehicle-prefilled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const width of [1280, 375]) {
    test(`AUT-3776: the chosen vehicle names and links its open appointment, also after a 409, at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const corePage = new AutoCorePage(page, P.page.title)
      await setupPlannerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 409, code: 'VEHICLE_HAS_ACTIVE_ORDER', message: 'x', orderId: 'order-83', orderNumber: 'WO-2026-0083' }),
          })
          return
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [{ id: 'order-83', order_number: 'WO-2026-0083', status: 'SCHEDULED', vehicle_id: 'veh-1', scheduled_start_at: '2026-08-21T07:00:00.000Z' }],
            meta: { total: 1, page: 1, pageSize: 5, pageCount: 1 },
          }),
        })
      })
      await corePage.navigate('/workshop/planner?date=2026-08-21')
      await page.getByRole('button', { name: P.grid.bookSlot.replace('{{label}}', '09:30') }).click()
      await page.getByPlaceholder(P.createSheet.searchPlaceholder).fill('W-12345')
      await page.getByText('2020 VW Golf').click()

      const notice = page.getByTestId('planner-open-orders').getByRole('link')
      await expect(notice).toContainText('WO-2026-0083')
      await expect(notice).toContainText('21.08.2026')
      await expect(notice).toHaveAttribute('href', '/workshop/orders/order-83')
      if (width === 375) expect((await notice.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`aut-3776-planner-open-order-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: P.createSheet.createButton }).filter({ visible: true }).click()
      // Same day: the refusal becomes the second-order warning (AUT-4395); the linked order above stays the way to it.
      const warning = page.getByTestId('planner-second-order')
      await expect(warning).toContainText('WO-2026-0083')
      await warning.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-3776-planner-same-day-409-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await notice.click()
      await expect(page).toHaveURL(/\/workshop\/orders\/order-83/)
    })
  }

  test('AUT-3682: WHEN the advisor books a vehicle with an open recall THEN the sheet shows it checked and saving adds it as a task at 375px', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const corePage = new AutoCorePage(page, P.page.title)
    await setupPlannerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-gw'), (route) =>
      route.fulfill({ json: { id: 'veh-gw', make: 'VW', model: 'Golf', year: 2020, plate: 'DEMO-GW-2Y', customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' } } }),
    )
    const recall = { id: 'notice-recall', vehicle_id: 'veh-gw', type: 'RECALL', title: 'Synthetic brake line recall', body: null, status: 'OPEN', external_ref: 'SYN-R1', workshop_order_id: null, workshop_order_number: null }
    const campaign = { ...recall, id: 'notice-campaign', type: 'CAMPAIGN', title: 'Synthetic software campaign', external_ref: 'SYN-C1' }
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-gw/notices'), (route) =>
      route.fulfill({ json: { data: [recall, campaign], open_count: 2 } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      return route.fulfill({ status: 201, json: { id: 'order-new', order_number: 'WO-2026-0200', status: 'SCHEDULED' } })
    })
    const taskBodies: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/order-new/notice-tasks'), (route) => {
      taskBodies.push(route.request().postDataJSON())
      return route.fulfill({ status: 201, json: { id: 'task-1' } })
    })

    const start = encodeURIComponent('2026-08-21T07:30:00.000Z')
    const end = encodeURIComponent('2026-08-21T08:30:00.000Z')
    await corePage.navigate(`/workshop/planner?date=2026-08-21&action=create&vehicleId=veh-gw&bayId=${BAY_ID}&start=${start}&end=${end}`)

    const banner = page.getByTestId('vehicle-notice-banner')
    await expect(banner).toContainText(recall.title)
    await expect(banner).toContainText(campaign.title)
    const boxes = banner.getByRole('checkbox', { name: deWorkshop.vehicleNotices.takeAsTask })
    await expect(boxes.first()).toBeChecked()
    await expect(boxes.last()).not.toBeChecked()
    // The sheet makes every button 44px on phones; the checkbox must stay a square box.
    await expect.poll(async () => (await boxes.first().boundingBox())?.height).toBe(16)
    await expectNoPageScroll(page)
    await banner.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-3682-planner-open-recall-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: P.createSheet.createButton }).filter({ visible: true }).click()
    await expect(page.getByText(P.createSheet.toastScheduled)).toBeVisible()
    await expect.poll(() => taskBodies).toEqual([{ notice_id: recall.id }])
    expect(problems).toEqual([])
  })

  test('AUT-1926: orderId schedules the existing order instead of creating a second one', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    const corePage = new AutoCorePage(page, P.page.title)
    await setupPlannerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-gw'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'veh-gw',
          make: 'VW',
          model: 'Golf',
          year: 2020,
          plate: 'DEMO-GW-2Y',
          customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
        }),
      }),
    )
    const writes: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/order-sched'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'order-sched', order_number: 'WO-2026-0888', status: 'INTAKE', mechanic_id: 'mech-1', bay_id: null, scheduled_start_at: null, scheduled_end_at: null }),
        })
        return
      }
      if (route.request().method() === 'PATCH') {
        writes.push(`PATCH ${route.request().postData() ?? ''}`)
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'order-sched' }) })
        return
      }
      await route.fallback()
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      if (route.request().method() === 'POST') writes.push('POST /api/workshop/orders')
      await route.fallback()
    })

    const start = '2026-08-21T07:00:00.000Z'
    const end = '2026-08-21T08:00:00.000Z'
    await corePage.navigate(
      `/workshop/planner?date=2026-08-21&action=create&vehicleId=veh-gw&orderId=order-sched&bayId=${BAY_ID}&start=${start}&end=${end}`,
    )
    await expect(page.locator('#planner-start')).not.toHaveValue('')
    await expect(page.getByText('Termin für Auftrag WO-2026-0888 festlegen.')).toBeVisible()
    await expect(page.locator('#planner-search')).toHaveCount(0)
    expect(problems).toEqual([])
    await testInfo.attach('aut-1926-order-schedule-prefilled-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Termin speichern' }).first().click()
    await page.waitForURL(/\/workshop\/orders\/order-sched/)
    expect(writes).toHaveLength(1)
    expect(writes[0]).toContain('PATCH')
    expect(writes[0]).toContain(BAY_ID)
    expect(writes[0]).toContain(start)
    expect(writes[0]).not.toContain('mechanicId')
  })

  test('AUT-1767: unknown or foreign vehicleId is ignored and reported', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, [/^404: .*\/api\/vehicles\/veh-foreign$/, /^console: Failed to load resource.*404/])
    await mockShellRoutes(page)
    const corePage = new AutoCorePage(page, P.page.title)
    await setupPlannerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-foreign'), (route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not found' }) }),
    )
    await corePage.navigate('/workshop/planner?date=2026-08-21&action=create&vehicleId=veh-foreign')
    await expect(page.getByText(P.createSheet.toastVehicleNotFound)).toBeVisible()
    await expect(page.getByTestId('planner-selected-vehicle')).toHaveCount(0)
    await page.waitForTimeout(400)
    expect(problems).toEqual([])
    await testInfo.attach('aut-1767-vehicle-unknown-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2075: zero hits show the empty state', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, P.page.title)
    await setupPlannerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: { vehicles: [], customers: [] },
          meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
        }),
      }),
    )
    await corePage.navigate('/workshop/planner?date=2026-08-21')
    await page.getByRole('button', { name: P.grid.bookSlot.replace('{{label}}', '09:30') }).click()
    await page.locator('#planner-search').fill('Unbekannt')
    await expect(page.getByTestId('planner-search-empty')).toHaveText(P.createSheet.noResults)
    await testInfo.attach('aut-2075-search-empty-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  const emptySearch = (route: import('@playwright/test').Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { vehicles: [], customers: [] }, meta: { total: 0, page: 1, limit: 20, totalPages: 0 } }),
    })
  const registeredVehicle = {
    id: 'veh-new',
    make: 'Fiat',
    model: 'Punto',
    year: 2012,
    plate: 'W-NEU2',
    customer: { id: 'cust-new', first_name: 'Susanne', last_name: 'Andere', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
  }
  const intake = deWorkshop.orderIntake

  async function openUnknownPlateSheet(page: Page, term: string) {
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', [])
    await setupPlannerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), emptySearch)
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')
    await page.getByRole('button', { name: P.grid.bookSlot.replace('{{label}}', '09:30') }).click()
    await page.locator('#planner-search').fill(term)
    await expect(page.getByTestId('planner-search-empty')).toBeVisible()
  }

  async function fillQuickRegister(page: Page, values: Record<string, string>) {
    const form = page.getByTestId('planner-quick-register')
    for (const [name, value] of Object.entries(values)) {
      // Required customer fields (AUT-2479) carry a visible label; the vehicle fields a placeholder.
      const byPlaceholder = form.getByPlaceholder(name, { exact: true })
      await ((await byPlaceholder.count()) > 0 ? byPlaceholder : form.getByLabel(name, { exact: true })).fill(value)
    }
  }
  const customerAndCar = {
    [intake.firstName]: 'Susanne',
    [intake.lastName]: 'Andere',
    [intake.street]: 'Hauptstraße 1',
    [intake.zip]: '1010',
    [intake.city]: 'Wien',
    [intake.makePlaceholder]: 'Fiat',
    [intake.modelPlaceholder]: 'Punto',
    [intake.yearPlaceholder]: '2012',
  }

  for (const width of [1280, 375]) {
    test(`AUT-2076: WHEN a plate finds nothing THEN the sheet registers customer and vehicle, selects it and keeps the slot at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = trackErrors(page)
      let registerBody: Record<string, unknown> | undefined
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
        registerBody = route.request().postDataJSON()
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(registeredVehicle) })
      })
      await openUnknownPlateSheet(page, 'w-neu2')
      const startBefore = await plannerWindowValue(page, 'start')

      await page.getByTestId('planner-quick-register-open').click()
      await expect(page.getByTestId('planner-quick-register').getByPlaceholder(intake.platePlaceholder)).toHaveValue('W-NEU2')
      await fillQuickRegister(page, { ...customerAndCar, [intake.phone]: '0699 1111111' })
      await testInfo.attach(`aut-2076-quick-register-form-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: P.quickRegister.save }).click()
      await expect(page.getByTestId('planner-selected-vehicle')).toContainText('Susanne Andere')
      await expect(page.getByTestId('planner-quick-register')).toHaveCount(0)
      await expectPlannerWindow(page, 'start', startBefore)
      await expect(page.getByRole('button', { name: P.createSheet.createButton })).toBeEnabled()
      expect(registerBody).toMatchObject({ plate: 'W-NEU2', firstName: 'Susanne', lastName: 'Andere', phone: '0699 1111111', make: 'Fiat', year: 2012 })
      expect(errors).toEqual([])
      await testInfo.attach(`aut-2076-vehicle-selected-slot-kept-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2076: WHEN the phone matches a known customer THEN a duplicate hint shows before saving', async ({ page }, testInfo) => {
    await openUnknownPlateSheet(page, 'W-NEU2')
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => {
      if (!route.request().url().includes('0699')) return emptySearch(route)
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: { vehicles: [], customers: [{ id: 'cust-1', first_name: 'Max', last_name: 'Mustermann', phone: '0699 1111111', vehicles: [] }] },
          meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
        }),
      })
    })
    await page.getByTestId('planner-quick-register-open').click()
    await page.getByTestId('planner-quick-register').getByPlaceholder(intake.phone).fill('0699 1111111')
    await expect(page.getByTestId('planner-quick-register-duplicate')).toContainText('Max Mustermann')
    await testInfo.attach('aut-2076-duplicate-hint-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2076: WHEN register answers with an email/phone match THEN the advisor picks the existing customer and the vehicle is selected with the slot unchanged at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const bodies: Record<string, unknown>[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>)
      if (bodies.length === 1) {
        await route.fulfill({
          status: 409,
          json: {
            statusCode: 409,
            code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
            message: 'Customer exists',
            candidateCustomerId: 'cust-max',
            candidateName: 'Max Mustermann',
            candidatePhone: '0699 1111111',
          },
        })
        return
      }
      await route.fulfill({ status: 201, json: { ...registeredVehicle, customer: { id: 'cust-max', first_name: 'Max', last_name: 'Mustermann', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' } } })
    })
    const errors = trackErrors(page, { status: 409, urlSuffix: '/api/workshop/register' })
    await openUnknownPlateSheet(page, 'W-NEU2')
    const startBefore = await plannerWindowValue(page, 'start')
    await page.getByTestId('planner-quick-register-open').click()
    await fillQuickRegister(page, { ...customerAndCar, [intake.phone]: '0699 1111111' })
    await page.getByRole('button', { name: P.quickRegister.save }).click()

    const match = page.getByTestId('customer-match')
    await expect(match).toContainText('Max Mustermann')
    await match.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2076-customer-match-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await match.getByRole('button', { name: deWorkshop.quickRegister.match.useExisting }).click()
    await expect(page.getByTestId('planner-selected-vehicle')).toContainText('Max Mustermann')
    await expectPlannerWindow(page, 'start', startBefore)
    expect(bodies[1]).toMatchObject({ customerId: 'cust-max' })
    expect(errors).toEqual([])
    await testInfo.attach('aut-2076-match-existing-selected-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2076: WHEN the register call fails THEN an error toast shows and the form stays', async ({ page }, testInfo) => {
    const errors = trackErrors(page, { status: 400, urlSuffix: '/api/workshop/register' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) =>
      route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: deWorkshop.quickRegister.error }) }),
    )
    await openUnknownPlateSheet(page, 'W-NEU2')
    await page.getByTestId('planner-quick-register-open').click()
    await fillQuickRegister(page, customerAndCar)
    await page.getByRole('button', { name: P.quickRegister.save }).click()
    await expect(page.locator('[data-sonner-toast]')).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('planner-quick-register')).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('aut-2076-register-error-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2076: WHEN DEMO (no register permission) finds nothing THEN no create button is offered', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'DEMO'))
    await openUnknownPlateSheet(page, 'W-NEU2')
    await expect(page.getByTestId('planner-quick-register-open')).toHaveCount(0)
    await testInfo.attach('aut-2076-demo-no-register-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Shows no bays empty state', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const corePage = new AutoCorePage(page, P.page.title)
    await setupPlannerRoutes(page, { ...mockPlanner, bays: [] })
    await corePage.navigate('/workshop/planner')

    await expect(page.getByText(P.page.noBaysTitle)).toBeVisible()
    await expect(page.getByRole('link', { name: P.page.goToSettings })).toHaveAttribute('href', '/settings/bays')
    // AUT-2724: the settings entry is a real link.
    await testInfo.attach(`registry-parity-planner-settings-link-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Shows the bays settings link at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const corePage = new AutoCorePage(page, P.page.title)
    await setupPlannerRoutes(page, { ...mockPlanner, bays: [] })
    await corePage.navigate('/workshop/planner')

    await expect(page.getByRole('link', { name: P.page.goToSettings })).toHaveAttribute('href', '/settings/bays')
    await testInfo.attach('registry-parity-planner-settings-link-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Create booking shows collision toast on 409', async ({ page }) => {
    const corePage = new AutoCorePage(page, P.page.title)
    await setupPlannerRoutes(page)

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Bay is already occupied by WO-2026-0099' }),
        })
        return
      }
      await route.fallback()
    })

    await corePage.navigate('/workshop/planner?date=2026-08-21')
    await page.getByRole('button', { name: P.page.createOrder }).click()
    await page.getByPlaceholder(P.createSheet.searchPlaceholder).fill('W-12345')
    await page.getByText('2020 VW Golf').click()
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Planner Bay 01' }).click()
    await fillPlannerWindow(page, 'start', '2026-08-21T09:00')
    await fillPlannerWindow(page, 'end', '2026-08-21T10:00')
    await page.getByRole('button', { name: P.createSheet.createButton }).click()

    await expect(
      page.getByText('Die Anfrage steht im Konflikt mit dem aktuellen Stand.'),
    ).toBeVisible()
    await expect(page.getByText('Bay is already occupied by WO-2026-0099')).not.toBeVisible()
  })

  const CONFIRM = P.createSheet.confirmation

  /** Renders the order page the sheet navigates to, so the flow ends on a loaded page without unmocked calls. */
  async function mockCreatedOrderPage(page: Page, communications: unknown[] = []) {
    const order = createMockWorkshopOrder({ id: 'order-new', order_number: 'WO-2026-0200', status: 'SCHEDULED' })
    const vehicleId = order.vehicle?.id ?? 'veh-1'
    await mockJson(page, '/api/workshop/orders/order-new', order)
    await mockJson(page, '/api/workshop/orders/order-new/**', [])
    for (const sub of ['estimates', 'mechanic-findings', 'warranty-claims']) await mockJson(page, `/api/workshop/orders/order-new/${sub}`, [])
    await mockJson(page, '/api/workshop/orders/order-new/check-in', null)
    await mockJson(page, '/api/workshop/orders/order-new/communications', { data: communications })
    await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: [] })
    await mockJson(page, `/api/tyre-sets/by-vehicle/${vehicleId}`, [])
    await mockJson(page, '/api/workshop-orders/order-new/tyre-measurements', { data: [] })
    await mockJson(page, '/api/workshop-orders/order-new/tyre-measurements/media', { data: [] })
    const emptyPage = { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 0 } }
    await mockJson(page, `/api/vehicles/${vehicleId}`, createMockVehicle({ id: vehicleId }))
    await mockJson(page, `/api/vehicles/${vehicleId}/notices`, { data: [], open_count: 0 })
    await mockJson(page, `/api/vehicles/${vehicleId}/inspection-records`, emptyPage)
    await mockJson(page, '/api/workshop-orders/order-new/measurements', emptyPage)
    await mockJson(page, '/api/workshop-orders/inspection-device-sources', emptyPage)
    await mockJson(page, '/api/settings/catalog-providers', [])
    await mockJson(page, '/api/finance/settings', {})
  }

  /** Waits until the toast is fully faded in, so a screenshot shows it and not a half-transparent frame. */
  async function settledToast(page: Page, text: string) {
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect(toast).toHaveCSS('opacity', '1')
  }

  async function setupConfirmationFlow(
    page: Page,
    customer: Record<string, unknown>,
    confirmation: { status: 'QUEUED' | 'SKIPPED'; skip_reason: string | null },
  ) {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    await setupPlannerRoutes(page)
    await mockCreatedOrderPage(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            vehicles: [
              { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-12345', customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann', ...customer } },
            ],
            customers: [],
          },
          meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'order-new', order_number: 'WO-2026-0200', status: 'SCHEDULED' }) })
        : route.fallback(),
    )
    const requests: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/order-new/appointment-confirmation'), (route) => {
      requests.push(route.request().url())
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(confirmation) })
    })
    return { requests, problems }
  }

  async function pickVehicleInSlotSheet(page: Page) {
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')
    await page.getByRole('button', { name: P.grid.bookSlot.replace('{{label}}', '09:30') }).click()
    await page.getByPlaceholder(P.createSheet.searchPlaceholder).fill('W-12345')
    await page.getByText('2020 VW Golf').click()
  }

  async function createAndLand(page: Page) {
    await page.getByRole('button', { name: P.createSheet.createButton }).click()
    await expect(page.getByRole('heading', { name: 'WO-2026-0200' })).toBeVisible()
  }

  const QUEUED = { status: 'QUEUED', skip_reason: null } as const

  for (const width of [1280, 375]) {
    test(`AUT-2079: WHEN the customer has a confirmed email THEN the confirmation is preselected with a preview and sent after creating at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { requests, problems } = await setupConfirmationFlow(page, { email: 'kunde@example.com', contact_email_ok: true }, QUEUED)
      await pickVehicleInSlotSheet(page)

      const option = page.getByTestId('planner-confirmation')
      await expect(option.getByRole('checkbox')).toBeChecked()
      await expect(page.getByTestId('planner-confirmation-preview')).toHaveText(`An kunde@example.com · 21.08.2026, 09:30`)
      const box = await option.locator('label').boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
      const checkboxBox = await option.getByRole('checkbox').boundingBox()
      expect(checkboxBox?.height ?? 0).toBeLessThanOrEqual(20)
      // At 375px the sticky footer covers the option below the time fields: centre it, then prove it is not covered.
      await option.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await option.getByRole('checkbox').click({ trial: true })
      await testInfo.attach(`aut-2079-confirmation-preselected-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await createAndLand(page)
      await settledToast(page, CONFIRM.toastQueued)
      expect(requests).toHaveLength(1)
      expect(problems).toEqual([])
      await testInfo.attach(`aut-2079-confirmation-queued-toast-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2079: WHEN the advisor unticks the confirmation THEN no confirmation request is sent', async ({ page }, testInfo) => {
    const { requests, problems } = await setupConfirmationFlow(page, { email: 'kunde@example.com', contact_email_ok: true }, QUEUED)
    await pickVehicleInSlotSheet(page)
    await page.getByTestId('planner-confirmation').getByRole('checkbox').click()
    await expect(page.getByTestId('planner-confirmation').getByRole('checkbox')).not.toBeChecked()
    await testInfo.attach('aut-2079-confirmation-unticked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await createAndLand(page)
    expect(requests).toHaveLength(0)
    expect(problems).toEqual([])
  })

  test('AUT-2079: WHEN the customer has no email THEN the option is disabled with the reason and nothing is sent', async ({ page }, testInfo) => {
    const { requests, problems } = await setupConfirmationFlow(page, { email: null, contact_email_ok: false }, QUEUED)
    await pickVehicleInSlotSheet(page)
    await expect(page.getByTestId('planner-confirmation').getByRole('checkbox')).toBeDisabled()
    await expect(page.getByTestId('planner-confirmation-preview')).toHaveText(CONFIRM.unavailable.noEmail)
    await testInfo.attach('aut-2079-confirmation-no-email-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await createAndLand(page)
    expect(requests).toHaveLength(0)
    expect(problems).toEqual([])
  })

  test('AUT-2079: WHEN the server refuses for missing consent THEN the order stays planned and a warning shows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 1000 })
    const { requests, problems } = await setupConfirmationFlow(page, { email: 'kunde@example.com', contact_email_ok: true }, { status: 'SKIPPED', skip_reason: 'CONSENT_BLOCKED' })
    await pickVehicleInSlotSheet(page)
    await createAndLand(page)
    await settledToast(page, CONFIRM.toast.consentBlocked)
    await settledToast(page, P.createSheet.toastScheduled)
    expect(requests).toHaveLength(1)
    expect(problems).toEqual([])
    await testInfo.attach('aut-2079-confirmation-consent-blocked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2079: WHEN the order has a sent confirmation THEN the communication history lists it', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    await mockCreatedOrderPage(page, [
      {
        id: 'outbox-1',
        kind: 'APPOINTMENT_CONFIRMATION_EMAIL',
        channel: 'EMAIL',
        version: null,
        occurred_at: '2026-08-17T06:00:00.000Z',
        status: 'SENT',
        decision: null,
        actor_name: null,
      },
    ])
    await page.setViewportSize({ width: 1280, height: 1000 })
    await new AutoCorePage(page, '').navigate('/workshop/orders/order-new')
    const entry = page.getByText(deWorkshop.communicationTimeline.appointmentEmail.SENT)
    await entry.scrollIntoViewIfNeeded()
    await expect(entry).toBeVisible()
    expect(problems).toEqual([])
    await testInfo.attach('aut-2079-communication-history-confirmation-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  const onlineRequest = {
    requestId: 'req-online-1',
    bayId: BAY_ID,
    customerName: 'Klaus Kombi',
    start: '2026-08-21T06:00:00.000Z',
    end: '2026-08-21T08:00:00.000Z',
  }

  for (const width of [1280, 375]) {
    test(`AUT-3812: WHEN an online request holds a bay THEN the day grid draws it at its bay and time at ${width}px`, async ({ page }, testInfo) => {
      // Slots start on the half hour (opening at 07:30).
      const slotAligned = { ...onlineRequest, start: '2026-08-21T06:30:00.000Z', end: '2026-08-21T08:30:00.000Z' }
      const problems = watchForErrors(page)
      await mockShellRoutes(page)
      await page.setViewportSize({ width, height: 812 })
      await setupPlannerRoutes(page, { ...mockPlanner, onlineRequests: [slotAligned] } as typeof mockPlanner)
      await page.addInitScript(() => window.localStorage.setItem('workshop-planner-view', 'day'))
      await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')

      const block = page.getByTestId('planner-online-request-req-online-1')
      await expect(block).toContainText('Online-Anfrage · Klaus Kombi')
      await expect(block).toContainText('08:30–10:30')
      // The block starts and ends with the 08:30 and 09:30 slots of its bay row.
      const first = page.getByTestId(`planner-slot-${BAY_ID}__2026-08-21T06:30:00.000Z`)
      const last = page.getByTestId(`planner-slot-${BAY_ID}__2026-08-21T07:30:00.000Z`)
      await expect(async () => {
        const [from, to, box] = await Promise.all([first.boundingBox(), last.boundingBox(), block.boundingBox()])
        expect(Math.round(Math.abs(box!.x - from!.x))).toBeLessThanOrEqual(2)
        expect(Math.round(Math.abs(box!.x + box!.width - (to!.x + to!.width)))).toBeLessThanOrEqual(2)
        expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44)
      }).toPass()
      await expectNoPageScroll(page)
      expect(problems, 'console, page and network errors').toEqual([])
      await testInfo.attach(`aut-3812-planner-day-online-request-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-3812: WHEN the week view shows a held time THEN a click on it opens the request', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await setupPlannerRoutes(page, { ...mockPlanner, onlineRequests: [onlineRequest] } as typeof mockPlanner)
    await page.addInitScript(() => window.localStorage.setItem('workshop-planner-view', 'week'))
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')

    const cell = page.getByTestId(`planner-week-slot-${BAY_ID}__2026-08-21`)
    const block = cell.getByTestId('planner-online-request-req-online-1')
    await expect(block).toContainText('Online-Anfrage · Klaus Kombi')
    await block.scrollIntoViewIfNeeded()
    await expectNoPageScroll(page)
    await testInfo.attach('aut-3812-planner-week-online-request-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    expect(problems, 'console, page and network errors').toEqual([])
    await block.click()
    await expect(page).toHaveURL(/\/workshop\/booking-requests\?action=.*reqonline1/)
  })

  for (const width of [1280, 375]) {
    test(`AUT-1895: WHEN scheduling hits a held bay THEN the message is German, names the customer and links the request at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const corePage = new AutoCorePage(page, P.page.title)
      await setupPlannerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            message: 'Bay is already held by an online booking request',
            code: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST',
            bookingRequestId: 'req-online-1',
            customerName: 'Klaus Kombi',
            startAt: '2026-08-21T06:00:00.000Z',
            endAt: '2026-08-21T08:00:00.000Z',
          }),
        })
      })

      await corePage.navigate('/workshop/planner?date=2026-08-21')
      await page.getByRole('button', { name: P.page.createOrder }).click()
      await page.getByPlaceholder(P.createSheet.searchPlaceholder).fill('W-12345')
      await page.getByText('2020 VW Golf').click()
      await page.getByRole('combobox').first().click()
      await page.getByRole('option', { name: 'Planner Bay 01' }).click()
      await fillPlannerWindow(page, 'start', '2026-08-21T08:30')
      await fillPlannerWindow(page, 'end', '2026-08-21T09:30')
      await page.getByRole('button', { name: P.createSheet.createButton }).click()

      const alert = page.getByTestId('planner-held-bay-alert')
      await expect(alert).toContainText('Dieser Arbeitsplatz ist durch eine Online-Anfrage von Klaus Kombi reserviert.')
      await expect(page.getByText('Bay is already held by an online booking request')).toHaveCount(0)
      const open = alert.getByRole('link', { name: P.onlineRequest.open })
      await expect(open).toBeInViewport()
      await testInfo.attach(`aut-1895-held-bay-toast-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await open.click()
      await expect(page).toHaveURL(/\/workshop\/booking-requests\?action=.*reqonline1/)
    })
  }

  test('Closed weekday empty state copy', async ({ page }) => {
    const corePage = new AutoCorePage(page, P.page.title)
    const closedPlanner = {
      ...mockPlanner,
      openings: mockPlanner.openings.map((row) => ({ ...row, isClosed: true })),
    }

    await setupPlannerRoutes(page, closedPlanner)
    await page.addInitScript(() => {
      window.localStorage.setItem('workshop-planner-view', 'day')
    })

    await corePage.navigate('/workshop/planner?date=2026-08-21')
    await expect(page.getByText(P.page.closedTitle)).toBeVisible()
    await expect(page.getByRole('link', { name: P.page.goToSettings })).toBeVisible()
  })

  test('Closed holiday empty state copy', async ({ page }) => {
    const corePage = new AutoCorePage(page, P.page.title)
    await setupPlannerRoutes(page)
    await page.addInitScript(() => {
      window.localStorage.setItem('workshop-planner-view', 'day')
    })

    await corePage.navigate('/workshop/planner?date=2026-12-24')
    await expect(
      page.getByText(P.grid.closedWithHoliday.replace('{{name}}', 'Nationalfeiertag')),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: P.page.goToSettings })).toBeVisible()
  })

  // AUT-1065: WHEN /workshop/planner renders at 390px THEN every bay row, including its chips, is fully visible.
  test('WHEN /workshop/planner renders at 390px THEN every bay row, including its chips, is fully visible', async ({
    page,
  }, testInfo) => {
    const bay1 = createMockBay({ id: 'bay-1065-1', name: 'Bay 1', isActive: true, sortOrder: 1 })
    const bay2 = createMockBay({ id: 'bay-1065-2', name: 'Bay 2', isActive: true, sortOrder: 2 })
    const plannerWithTwoBays = {
      ...mockPlanner,
      bays: [bay1, bay2],
      bookings: [
        {
          orderId: 'order-1065-1',
          orderNumber: 'WO-2026-1065',
          status: 'SCHEDULED',
          occupancyKind: 'BOOKING',
          bayId: bay1.id,
          mechanicId: 'mech-1',
          mechanicName: 'Max Mustermann',
          scheduledStartAt: '2026-08-21T07:00:00.000Z',
          scheduledEndAt: '2026-08-21T09:00:00.000Z',
          vehicle: { id: 'v-1', make: 'VW', model: 'Golf', plate: 'W-1065A' },
          customer: { id: 'c-1', name: 'Kunde Eins' },
        },
        {
          orderId: 'order-1065-2',
          orderNumber: 'WO-2026-1066',
          status: 'IN_PROGRESS',
          occupancyKind: 'BOOKING',
          bayId: bay2.id,
          mechanicId: 'mech-2',
          mechanicName: 'Anna Gruber',
          scheduledStartAt: '2026-08-21T08:00:00.000Z',
          scheduledEndAt: '2026-08-21T10:00:00.000Z',
          vehicle: { id: 'v-2', make: 'Audi', model: 'A4', plate: 'W-1065B' },
          customer: { id: 'c-2', name: 'Kunde Zwei' },
        },
      ],
    }

    await page.setViewportSize({ width: 390, height: 812 })
    await setupPlannerRoutes(page, plannerWithTwoBays)
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')

    for (const orderId of ['order-1065-1', 'order-1065-2']) {
      const chip = page.getByTestId(`planner-booking-${orderId}`)
      await expect(chip).toBeVisible()
      const geometry = await chip.evaluate((el) => {
        const chipBox = el.getBoundingClientRect()
        const gridContainer = el.closest('.overflow-x-auto')
        const gridBox = gridContainer?.getBoundingClientRect()
        return {
          chipBottom: chipBox.bottom,
          chipTop: chipBox.top,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          gridBottom: gridBox ? gridBox.bottom : null,
          gridTop: gridBox ? gridBox.top : null,
        }
      })
      expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.clientHeight + 1)
      if (geometry.gridBottom !== null && geometry.gridTop !== null) {
        expect(geometry.chipTop).toBeGreaterThanOrEqual(geometry.gridTop - 1)
        expect(geometry.chipBottom).toBeLessThanOrEqual(geometry.gridBottom + 1)
      }
    }

    await testInfo.attach('workshop-planner-de-390', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(page.getByTestId('planner-booking-order-1065-2')).toBeVisible()
    await testInfo.attach('workshop-planner-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  // AUT-2081: today is Mo 17.08.2026 (fixed clock of this describe).
  for (const width of [375, 1280]) {
    test(`AUT-2081: WHEN the user jumps to a date and presses Heute THEN the planner shows that date and returns to today at ${width}`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockShellRoutes(page)
      await setupPlannerRoutes(page)
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, P.page.title).navigate('/workshop/planner')
      await page.getByRole('radio', { name: P.viewMode.week, exact: true }).click()
      await expect(page.getByRole('radio', { name: P.viewMode.week, exact: true })).toBeChecked()

      const jump = page.getByTestId('planner-date-jump')
      const today = page.getByRole('button', { name: P.page.today, exact: true })
      await expect(jump).toHaveValue('17.08.2026')
      await expect(today).toBeDisabled()
      await expect(page.locator('[data-today="true"]')).toHaveCount(1)
      await testInfo.attach(`planner-today-marked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await jump.fill('15.09.2026')
      await expect(jump).toHaveValue('15.09.2026')
      await expect(page.locator('[data-today="true"]')).toHaveCount(0)
      await expect(today).toBeEnabled()
      if (width === 375) expect((await today.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`planner-date-jumped-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await today.click()
      await expect(jump).toHaveValue('17.08.2026')
      await expect(page.locator('[data-today="true"]')).toHaveCount(1)
      await expect(today).toBeDisabled()
      await testInfo.attach(`planner-heute-returned-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }

  test('AUT-2081: WHEN T is pressed after paging THEN the planner returns to today', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellRoutes(page)
    await setupPlannerRoutes(page)
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner')
    const jump = page.getByTestId('planner-date-jump')
    await page.getByRole('button', { name: P.page.next, exact: true }).click()
    await expect(jump).not.toHaveValue('17.08.2026')
    await page.locator('body').press('t')
    await expect(jump).toHaveValue('17.08.2026')
    await testInfo.attach('planner-key-t-today-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  // AUT-2077: appointment type + quick durations in the create dialog.
  const appointmentTypes = [
    { id: 'type-service', name: 'Service', defaultDurationMinutes: 120, isOnlineBookable: true, isActive: true, sortOrder: 1 },
    { id: 'type-pickerl', name: '§57a-Begutachtung', defaultDurationMinutes: 60, isOnlineBookable: true, isActive: true, sortOrder: 2 },
  ]

  // Screenshots must not catch the button colour transition half way.
  async function freezeTransitions(page: Page) {
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' })
  }

  async function openCreateWithVehicle(page: Page, role: 'SALES' | 'DEMO', types: unknown[] | null) {
    await page.addInitScript((activeRole) => {
      window.localStorage.setItem('e2e-online-booking-enabled', 'true')
      window.localStorage.setItem('e2e-active-role', activeRole)
    }, role)
    await mockShellRoutes(page)
    await mockJson(page, '/api/online-booking/requests/summary', { count: 0, nextExpiresAt: null })
    await mockJson(page, '/api/online-booking/requests', { items: [] })
    await setupPlannerRoutes(page)
    const typeRequests: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/appointment-types'), (route) => {
      typeRequests.push(route.request().url())
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(types ?? []) })
    })
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')
    await page.getByRole('button', { name: P.grid.bookSlot.replace('{{label}}', '09:30') }).click()
    await page.getByPlaceholder(P.createSheet.searchPlaceholder).fill('W-12345')
    await page.getByText('2020 VW Golf').click()
    await freezeTransitions(page)
    return typeRequests
  }

  for (const width of [1280, 375]) {
    test(`AUT-2077: WHEN an appointment type is chosen THEN the end is start + duration and the order is created with its type at ${width}px`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await page.setViewportSize({ width, height: 900 })
      let body: Record<string, unknown> | null = null
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        body = route.request().postDataJSON()
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'order-new', order_number: 'WO-2026-0201', status: 'SCHEDULED' }),
        })
      })
      await openCreateWithVehicle(page, 'SALES', appointmentTypes)
      await expectPlannerWindow(page, 'end', '2026-08-21T10:30')

      const trigger = page.locator('#planner-appointment-type')
      if (width === 375) expect((await trigger.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await trigger.click()
      await page.getByRole('option', { name: 'Service (120 min)' }).click()

      await expectPlannerWindow(page, 'start', '2026-08-21T09:30')
      await expectPlannerWindow(page, 'end', '2026-08-21T11:30')
      await expect(page.locator('#planner-issue')).toHaveValue('Service')
      await expect(page.getByRole('button', { name: '2 h' })).toHaveAttribute('aria-pressed', 'true')
      await testInfo.attach(`aut-2077-type-chosen-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: P.createSheet.createButton }).click()
      await expect(page.getByText(P.createSheet.toastScheduled)).toBeVisible()
      expect(body).toMatchObject({ appointmentTypeId: 'type-service', reportedIssue: 'Service', scheduledEndAt: '2026-08-21T09:30:00.000Z' })
      expect(problems.filter((problem) => !problem.includes('/api/workshop/orders/order-new'))).toEqual([])
    })
  }

  test('AUT-2077: WHEN a quick duration is tapped THEN the end follows (0,5 h, 4 h, full day until closing)', async ({ page }, testInfo) => {
    await openCreateWithVehicle(page, 'SALES', appointmentTypes)
    await page.locator('#planner-appointment-type').click()
    await page.getByRole('option', { name: 'Service (120 min)' }).click()
    await expectPlannerWindow(page, 'end', '2026-08-21T11:30')
    await page.getByRole('button', { name: P.createSheet.durationMinutes.replace('{{minutes}}', '30') }).click()
    await expectPlannerWindow(page, 'end', '2026-08-21T10:00')
    // A hand-picked duration drops the type, so the task never claims another duration.
    await expect(page.locator('#planner-appointment-type')).toContainText(P.createSheet.appointmentTypeNone)
    await page.getByRole('button', { name: P.createSheet.durationHours.replace('{{hours}}', '4') }).click()
    await expectPlannerWindow(page, 'end', '2026-08-21T13:30')
    await page.getByRole('button', { name: P.createSheet.durationDay }).click()
    await expectPlannerWindow(page, 'end', '2026-08-21T17:00')
    await expect(page.getByRole('button', { name: P.createSheet.durationDay })).toHaveAttribute('aria-pressed', 'true')
    await testInfo.attach('aut-2077-duration-full-day-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  // AUT-4141: the appointment type names the bay kind; the planner warns and offers the fitting bay.
  const alignmentBay = createMockBay({ id: 'bay-planner-align', name: 'Achsmessstand', kind: 'ALIGNMENT', isActive: true, sortOrder: 2 })
  const liftBay = { ...mockBay, kind: 'LIFT' as const }

  test('AUT-4141: WHEN a type needing the alignment stand is chosen on a lift THEN the sheet warns and one click switches to the stand', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    const alignmentType = { id: 'type-align', name: 'Achsvermessung', defaultDurationMinutes: 60, isOnlineBookable: true, isActive: true, sortOrder: 1, requiredBayKind: 'ALIGNMENT' }
    await openCreateWithVehicle(page, 'SALES', [alignmentType])
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) =>
      route.fulfill({ json: { ...mockPlanner, bays: [liftBay, alignmentBay] } }),
    )
    await page.reload()
    await page.getByRole('button', { name: P.grid.bookSlot.replace('{{label}}', '09:30') }).first().click()
    await page.getByPlaceholder(P.createSheet.searchPlaceholder).fill('W-12345')
    await page.getByText('2020 VW Golf').click()
    await page.locator('#planner-appointment-type').click()
    await page.getByRole('option', { name: 'Achsvermessung (60 min)' }).click()

    const note = page.getByTestId('planner-bay-fit')
    await expect(note).toContainText(P.bayFit.ALIGNMENT.replace('{{type}}', 'Achsvermessung'))
    await expect(page.getByRole('button', { name: P.createSheet.createButton })).toBeEnabled()
    const switchButton = note.getByRole('button', { name: P.bayFit.switch })
    await expect.poll(async () => Math.round((await switchButton.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await note.scrollIntoViewIfNeeded()
    await freezeTransitions(page)
    await testInfo.attach('aut-4141-bay-fit-warning-create-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await switchButton.click()
    await expect(note).toHaveCount(0)
    await expect(page.getByRole('dialog').getByRole('combobox').filter({ hasText: alignmentBay.name })).toBeVisible()
    expect(problems).toEqual([])
  })

  test('AUT-4141: WHEN a booking is dragged onto a bay its type cannot use THEN it moves, warns and one click moves it to the free stand', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const problems = watchForErrors(page)
    const orderPath = '/api/workshop/orders/0011'
    const booking: PlannerBooking = {
      ...overlapping[1]!,
      bayId: alignmentBay.id,
      bayRequirement: { kind: 'ALIGNMENT', typeName: 'Achsvermessung' },
    }
    const bookings = [booking]
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), async (route) => {
      if (route.request().method() === 'PATCH') Object.assign(booking, route.request().postDataJSON())
      await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
    })
    await setupPlannerRoutes(page, { ...mockPlanner, bays: [liftBay, alignmentBay], bookings, employeesAway: [] })
    await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${monday}&view=day`)
    const card = page.getByTestId('planner-booking-0011')
    const target = page.getByTestId(`planner-slot-${liftBay.id}__${monday}T05:30:00.000Z`)
    const [sourceBox, targetBox] = await Promise.all([visibleBox(card), visibleBox(target)])
    const patch = () => page.waitForRequest((request) => new URL(request.url()).pathname === orderPath && request.method() === 'PATCH')

    const drop = patch()
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 })
    await page.mouse.up()
    expect((await drop).postDataJSON()).toMatchObject({ bayId: liftBay.id })

    const warning = page.getByText(P.bayFit.ALIGNMENT.replace('{{type}}', 'Achsvermessung'))
    await expect(warning).toBeVisible()
    // A drop on another time also asks how to tell the customer; the warning waits behind that dialog.
    const notice = page.getByRole('dialog')
    if (await notice.isVisible()) await page.keyboard.press('Escape')
    await freezeTransitions(page)
    await page.getByRole('button', { name: P.bayFit.switch }).hover()
    await testInfo.attach('aut-4141-bay-fit-warning-drag-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    const switched = patch()
    await page.getByRole('button', { name: P.bayFit.switch }).click()
    expect((await switched).postDataJSON()).toMatchObject({ bayId: alignmentBay.id, expectedBayId: liftBay.id })
    await expect(warning).toHaveCount(0)
    expect(problems).toEqual([])
  })

  test('AUT-2077: WHEN the tenant has no appointment types THEN only the quick durations show', async ({ page }, testInfo) => {
    await openCreateWithVehicle(page, 'SALES', [])
    await expect(page.locator('#planner-appointment-type')).toHaveCount(0)
    await expect(page.getByRole('button', { name: P.createSheet.durationDay })).toBeVisible()
    await testInfo.attach('aut-2077-no-types-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2077: WHEN the role may not read appointment types THEN no request is sent and the picker is hidden', async ({ page }, testInfo) => {
    const typeRequests = await openCreateWithVehicle(page, 'DEMO', appointmentTypes)
    await expect(page.getByRole('button', { name: P.createSheet.durationDay })).toBeVisible()
    await expect(page.locator('#planner-appointment-type')).toHaveCount(0)
    expect(typeRequests).toEqual([])
    await testInfo.attach('aut-2077-role-without-types-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  const unassignedOrder = {
    orderId: 'wo-0009',
    orderNumber: 'WO-2026-0009',
    status: 'INTAKE',
    mechanicId: 'mech-1',
    mechanicName: 'Lukas Hofer',
    scheduledStartAt: '2026-08-21T10:00:00.000Z',
    scheduledEndAt: '2026-08-21T12:00:00.000Z',
    customer: null,
    vehicle: { id: 'veh-9', make: 'VW', model: 'Golf', year: 2020, plate: 'W-9A' },
  }

  for (const width of [1280, 375]) {
    test(`AUT-2072: WHEN an active order has no bay THEN the planner lists it with a count and opens the schedule sheet (${width}px)`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockShellRoutes(page)
      await page.setViewportSize({ width, height: 812 })
      await setupPlannerRoutes(page, { ...mockPlanner, unassignedOrders: [unassignedOrder], unassignedTotal: 1 } as typeof mockPlanner)
      await mockJson(page, '/api/workshop/orders/wo-0009', {
        id: 'wo-0009',
        order_number: 'WO-2026-0009',
        status: 'INTAKE',
        mechanicId: 'mech-1',
        bayId: null,
        scheduledStartAt: unassignedOrder.scheduledStartAt,
        scheduledEndAt: unassignedOrder.scheduledEndAt,
      })
      await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')

      const list = page.getByTestId('planner-unassigned')
      await expect(list.getByRole('heading', { name: 'Ohne Arbeitsplatz (1)' })).toBeVisible()
      await expect(list).toContainText('WO-2026-0009')
      await expect(list).toContainText('Lukas Hofer')
      const link = list.getByRole('link', { name: 'WO-2026-0009' })
      expect((await visibleBox(link)).height).toBeGreaterThanOrEqual(width === 375 ? 44 : 16)
      await expectNoPageScroll(page)
      await testInfo.attach(`aut-2072-unassigned-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      const schedule = list.getByRole('button', { name: 'WO-2026-0009 einplanen' })
      expect((await visibleBox(schedule)).height).toBeGreaterThanOrEqual(width === 375 ? 44 : 28)
      await schedule.click()
      await expect(page.getByRole('dialog')).toContainText(P.createSheet.scheduleTitle)
      expect(problems, 'console, page and network errors').toEqual([])
      await testInfo.attach(`aut-2072-schedule-sheet-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  // AUT-2407: an order taken in with an appointment but without bay and mechanic shows in the "No bay" list on its day.
  const appointmentOrder = { ...unassignedOrder, orderId: 'wo-0011', orderNumber: 'WO-2026-0011', mechanicId: null, mechanicName: null }
  for (const locale of ['de', 'en'] as const) {
    for (const width of [1280, 375]) {
      test(`AUT-2407: WHEN an intake order has an appointment but no bay THEN the planner lists it on its day (${locale}-${width})`, async ({ page }, testInfo) => {
        const problems = watchForErrors(page)
        await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), locale)
        await mockShellRoutes(page)
        await mockScopeContextHandshake(page)
        await page.setViewportSize({ width, height: 812 })
        await setupPlannerRoutes(page, { ...mockPlanner, unassignedOrders: [appointmentOrder], unassignedTotal: 1 } as typeof mockPlanner)
        await page.goto('/workshop/planner?date=2026-08-21')

        const list = page.getByTestId('planner-unassigned')
        await expect(list.getByRole('heading', { name: locale === 'de' ? 'Ohne Arbeitsplatz (1)' : 'No bay (1)' })).toBeVisible()
        await expect(list).toContainText('WO-2026-0011')
        await expectNoPageScroll(page)
        expect(problems, 'console, page and network errors').toEqual([])
        await testInfo.attach(`aut-2407-planner-no-bay-${locale}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  }

  const runningOrder = { ...unassignedOrder, orderId: 'wo-0010', orderNumber: 'WO-2026-0010', status: 'IN_PROGRESS' }

  async function openRunningOrderSheet(page: import('@playwright/test').Page, width: number) {
    await mockShellRoutes(page)
    await page.setViewportSize({ width, height: 812 })
    await setupPlannerRoutes(page, { ...mockPlanner, unassignedOrders: [runningOrder], unassignedTotal: 1 } as typeof mockPlanner)
    await mockJson(page, '/api/workshop/orders/wo-0010', {
      id: 'wo-0010',
      order_number: 'WO-2026-0010',
      status: 'IN_PROGRESS',
      mechanicId: 'mech-1',
      bayId: null,
      scheduledStartAt: runningOrder.scheduledStartAt,
      scheduledEndAt: runningOrder.scheduledEndAt,
    })
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')
    const list = page.getByTestId('planner-unassigned')
    await expect(list.getByRole('button', { name: 'Bühne für WO-2026-0010 zuweisen' })).toBeVisible()
    await expect(list.getByRole('button', { name: 'WO-2026-0010 einplanen' })).toHaveCount(0)
    return list
  }

  for (const width of [1280, 375]) {
    test(`AUT-2521: WHEN a running order has no bay THEN the planner offers "Bühne zuweisen" with the time locked and a reason (${width}px)`, async ({ page }, testInfo) => {
      const list = await openRunningOrderSheet(page, width)
      const assign = list.getByRole('button', { name: 'Bühne für WO-2026-0010 zuweisen' })
      expect((await visibleBox(assign)).height).toBeGreaterThanOrEqual(width === 375 ? 44 : 28)
      await testInfo.attach(`aut-2521-assign-bay-action-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await assign.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText(P.createSheet.assignBayTitle)
      await expect(page.locator('#planner-start')).toBeDisabled()
      await expect(page.locator('#planner-end')).toBeDisabled()
      await expect(page.getByTestId('planner-time-locked')).toHaveText(P.createSheet.timeLocked)
      await expect(page.getByTestId('planner-submit-reason')).toHaveText(P.createSheet.needBay)
      await expectNoPageScroll(page)
      await testInfo.attach(`aut-2521-assign-bay-sheet-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2521: WHEN a running order has neither bay nor slot THEN the time stays editable and the disabled save says why', async ({ page }, testInfo) => {
    await mockShellRoutes(page)
    await setupPlannerRoutes(page, {
      ...mockPlanner,
      unassignedOrders: [{ ...runningOrder, orderId: 'wo-0011', orderNumber: 'WO-2026-0011', scheduledStartAt: null, scheduledEndAt: null }],
      unassignedTotal: 1,
    } as typeof mockPlanner)
    await mockJson(page, '/api/workshop/orders/wo-0011', {
      id: 'wo-0011',
      order_number: 'WO-2026-0011',
      status: 'IN_PROGRESS',
      bayId: null,
      scheduledStartAt: null,
      scheduledEndAt: null,
    })
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')
    await page.getByTestId('planner-unassigned').getByRole('button', { name: 'Bühne für WO-2026-0011 zuweisen' }).click()

    await expect(page.locator('#planner-start')).toBeEnabled()
    await expect(page.locator('#planner-end')).toBeEnabled()
    await expect(page.getByTestId('planner-time-locked')).toHaveCount(0)
    await page.getByRole('dialog').getByRole('combobox').first().click()
    await page.getByRole('option').first().click()
    await expect(page.getByTestId('planner-submit-reason')).toHaveText(P.createSheet.needWindow)
    await expect(page.getByRole('dialog').getByRole('button', { name: P.createSheet.assignBayButton })).toBeDisabled()
    await testInfo.attach('aut-2521-slotless-needs-window-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of [1280, 375]) {
    test(`AUT-2521: WHEN a running order already has a bay THEN the planner offers no bay or schedule action (${width}px)`, async ({ page }, testInfo) => {
      await mockShellRoutes(page)
      await page.setViewportSize({ width, height: 812 })
      await setupPlannerRoutes(page, {
        ...mockPlanner,
        bookings: [
          createMockPlannerBooking({
            id: '0020',
            status: 'IN_PROGRESS',
            bayId: BAY_ID,
            scheduledStartAt: '2026-08-21T08:00:00.000Z',
            scheduledEndAt: '2026-08-21T10:00:00.000Z',
          }),
        ] as PlannerBooking[],
        unassignedOrders: [],
        unassignedTotal: 0,
      } as typeof mockPlanner)
      await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')

      await expect(page.getByTestId('planner-booking-order-0020')).toBeVisible()
      await expect(page.getByTestId('planner-unassigned')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /zuweisen|einplanen/i })).toHaveCount(0)
      await testInfo.attach(`aut-2521-running-with-bay-no-action-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-2521: WHEN the server refuses a bay for a running order THEN the reason shows in the open sheet', async ({ page }, testInfo) => {
    const runningRejected = async () => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-0010'), async (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback()
        return route.fulfill({
          status: 400,
          json: {
            statusCode: 400,
            code: 'WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED',
            message: 'Only the end of an IN_PROGRESS order can be changed',
          },
        })
      })
    }
    const list = await openRunningOrderSheet(page, 1280)
    await runningRejected()
    await list.getByRole('button', { name: 'Bühne für WO-2026-0010 zuweisen' }).click()
    await page.getByRole('dialog').getByRole('combobox').first().click()
    await page.getByRole('option').first().click()
    await page.getByRole('dialog').getByRole('button', { name: P.createSheet.assignBayButton }).click()

    await expect(page.getByTestId('planner-schedule-error')).toHaveText('Laufender Auftrag: nur das Ende lässt sich verlängern.')
    await expect(page.getByRole('dialog')).toBeVisible()
    await testInfo.attach('aut-2521-locked-error-inline-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2072: WHEN no order lacks a bay THEN the unassigned list is absent', async ({ page }, testInfo) => {
    await mockShellRoutes(page)
    await setupPlannerRoutes(page, { ...mockPlanner, unassignedOrders: [], unassignedTotal: 0 } as typeof mockPlanner)
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')
    await expect(page.getByTestId('planner-unassigned')).toHaveCount(0)
    await testInfo.attach('aut-2072-no-unassigned-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  // AUT-2480: a blocked "Werkstattauftrag anlegen" says why, directly under the button (375 and 1280 px).
  for (const width of [375, 1280]) {
    const vehicle = (customer: { id: string; first_name: string; last_name: string } | null) => ({
      id: 'veh-reason', make: 'VW', model: 'Golf', year: 2020, plate: 'DEMO-GW-2Y', customer,
    })

    async function openCreateSheet(page: Page, customer: { id: string; first_name: string; last_name: string } | null) {
      await mockShellRoutes(page)
      await page.setViewportSize({ width, height: 812 })
      await setupPlannerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-reason'), (route) => route.fulfill({ json: vehicle(customer) }))
      const start = '2026-08-21T07:00:00.000Z'
      const end = '2026-08-21T08:00:00.000Z'
      await new AutoCorePage(page, P.page.title).navigate(
        `/workshop/planner?date=2026-08-21&action=create&vehicleId=veh-reason&bayId=${BAY_ID}&start=${start}&end=${end}`,
      )
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('planner-selected-vehicle')).toBeVisible()
      const submit = dialog.getByRole('button', { name: P.createSheet.createButton, exact: true }).filter({ visible: true })
      const reason = dialog.getByTestId('disabled-reason').filter({ visible: true })
      return { dialog, submit, reason }
    }

    test(`AUT-2480: WHEN the end is before the start THEN "Werkstattauftrag anlegen" is disabled with the reason below it at ${width}px`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const { dialog, submit, reason } = await openCreateSheet(page, { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' })
      await expect(submit).toBeEnabled()
      await expect(reason).toHaveCount(0)
      await testInfo.attach(`aut-2480-planner-enabled-no-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await fillPlannerWindow(dialog, 'end', '2026-08-21T08:00')
      await expectReasonUnderButton(submit, reason, P.createSheet.reason.window)
      for (const id of ['#planner-start', '#planner-end']) await expect(dialog.locator(id)).toHaveAttribute('required', '')
      await submit.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2480-planner-end-before-start-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test(`AUT-2694: WHEN the sheet is tabbed through THEN "Werkstattauftrag anlegen" comes after the fields at ${width}px`, async ({ page }, testInfo) => {
      const { dialog } = await openCreateSheet(page, { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' })
      const order = await dialog.evaluate((root) => {
        const nodes = Array.from(root.querySelectorAll<HTMLElement>('#planner-search, #planner-end-time, #planner-issue, button'))
          .filter((node) => node.offsetParent !== null && node.textContent !== 'Schließen')
        const label = (node: HTMLElement) => (node.id || node.textContent?.trim() || '')
        return nodes.map(label)
      })
      const submitIndex = order.indexOf(P.createSheet.createButton)
      expect(submitIndex).toBeGreaterThan(order.indexOf('planner-end-time'))
      expect(submitIndex).toBeGreaterThan(order.indexOf('planner-issue'))

      await dialog.locator('#planner-issue').focus()
      await page.keyboard.press('Tab')
      await expect(dialog.getByRole('button', { name: P.createSheet.createButton, exact: true }).filter({ visible: true })).toBeFocused()
      await testInfo.attach(`aut-2694-planner-submit-last-in-tab-order-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`AUT-2694: WHEN a vehicle is chosen from the search THEN its plate shows once in the dialog at ${width}px`, async ({ page }, testInfo) => {
      const { dialog } = await openCreateSheet(page, null)
      const golf = { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-12345AB' }
      const customer = { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann', phone: '+43 664 1234567' }
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
        route.fulfill({
          json: {
            data: {
              customers: [{ ...customer, vehicles: [golf, { id: 'veh-2', make: 'Skoda', model: 'Octavia', year: 2018, plate: 'W-777X' }] }],
              vehicles: [{ ...golf, customer }],
            },
            meta: { total: 2, page: 1, limit: 20, totalPages: 1 },
          },
        }),
      )
      await dialog.locator('#planner-search').fill('Mustermann')
      await expect(dialog.getByRole('button', { name: /W-12345AB/ })).toHaveCount(1)
      await expect(dialog.getByText('W-12345AB')).toHaveCount(1)
      await dialog.getByRole('button', { name: /W-12345AB/ }).click()

      await expect(dialog.getByTestId('planner-selected-vehicle')).toContainText('W-12345AB')
      await expect(dialog.getByText('W-12345AB')).toHaveCount(1)
      // AUT-2526: the hit list closes after the pick, so the other vehicle is no longer listed.
      await expect(dialog.getByText('W-777X')).toHaveCount(0)
      await testInfo.attach(`aut-2694-planner-vehicle-once-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`AUT-2694: WHEN a lone customer vehicle is auto-selected THEN its plate shows once and no empty list remains at ${width}px`, async ({ page }, testInfo) => {
      const { dialog } = await openCreateSheet(page, null)
      const customer = { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann', phone: '+43 664 1234567' }
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
        route.fulfill({
          json: {
            data: { customers: [{ ...customer, vehicles: [{ id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-12345AB' }] }], vehicles: [] },
            meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
          },
        }),
      )
      await dialog.locator('#planner-search').fill('Mustermann')
      await expect(dialog.getByTestId('planner-selected-vehicle')).toContainText('W-12345AB')
      await expect(dialog.getByText('W-12345AB')).toHaveCount(1)
      await expect(dialog.getByTestId('planner-search-customer')).toHaveCount(0)
      await expect(dialog.getByTestId('planner-search-empty')).toHaveCount(0)
      await testInfo.attach(`aut-2694-planner-auto-selected-vehicle-once-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`AUT-2514: WHEN the server rejects a far-future window THEN a German error shows at the time fields and the input stays at ${width}px`, async ({ page }, testInfo) => {
      const { dialog, submit } = await openCreateSheet(page, { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({ status: 400, json: { code: 'WORKSHOP_DATE_OUT_OF_RANGE', message: 'WORKSHOP_DATE_OUT_OF_RANGE' } })
          : route.fallback(),
      )
      await fillPlannerWindow(dialog, 'start', '2099-12-21T08:00')
      await fillPlannerWindow(dialog, 'end', '2099-12-21T10:00')
      await submit.click()

      const error = dialog.getByTestId('planner-schedule-error')
      await expect(error).toHaveText('Das Datum liegt außerhalb des erlaubten Zeitraums.')
      await expectPlannerWindow(dialog, 'start', '2099-12-21T08:00')
      await expectPlannerWindow(dialog, 'end', '2099-12-21T10:00')
      await error.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2514-planner-date-out-of-range-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`AUT-2514: WHEN the window lies on a closed Sunday THEN a warning shows and saving is not blocked at ${width}px`, async ({ page }, testInfo) => {
      const { dialog, submit } = await openCreateSheet(page, { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' })
      const posts: Array<Record<string, string>> = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        posts.push(route.request().postDataJSON())
        return route.fulfill({ status: 400, json: { code: 'BAY_NOT_FOUND', message: 'stop' } })
      })
      await fillPlannerWindow(dialog, 'start', '2026-12-20T08:00')
      await fillPlannerWindow(dialog, 'end', '2026-12-20T10:00')

      const warning = dialog.getByText(P.createSheet.outsideHoursTitle)
      await expect(warning).toBeVisible()
      await expect(submit).toBeEnabled()
      await warning.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2514-planner-sunday-warning-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await submit.click()
      await expect.poll(() => posts.length).toBe(1)
      expect(posts[0]).toMatchObject({ scheduledStartAt: '2026-12-20T07:00:00.000Z', scheduledEndAt: '2026-12-20T09:00:00.000Z' })
    })

    test(`AUT-2480: WHEN the vehicle has no customer THEN the reason sits directly under "Werkstattauftrag anlegen" at ${width}px`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const { submit, reason } = await openCreateSheet(page, null)
      await expectReasonUnderButton(submit, reason, P.createSheet.reason.noCustomer)
      // One term for a vehicle without customer, the same word as in the intake dialog.
      await expect(page.getByTestId('planner-selected-vehicle')).toContainText(deWorkshop.orderIntake.noCustomer)
      await submit.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2480-planner-no-customer-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    // Negative: whatever blocks the sheet, a disabled planner button always has a visible reason line.
    test(`AUT-2480: no disabled planner button is without a reason line at ${width}px`, async ({ page }, testInfo) => {
      await mockShellRoutes(page)
      await page.setViewportSize({ width, height: 812 })
      await setupPlannerRoutes(page)
      await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21&action=create')
      const dialog = page.getByRole('dialog')
      const submit = dialog.getByRole('button', { name: P.createSheet.createButton, exact: true }).filter({ visible: true })
      const reasons = dialog.getByTestId('disabled-reason').filter({ visible: true })
      await expectReasonUnderButton(submit, reasons.filter({ hasText: P.createSheet.reason.vehicle }), P.createSheet.reason.vehicle)
      // One line for the submit button, none for the duration buttons: they work without a date (AUT-4131).
      await expect(reasons).toHaveCount(1)
      await testInfo.attach(`aut-2480-planner-blank-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test.describe('AUT-2694: planner dates in an English browser', () => {
    test.use({ locale: 'en-US' })

    for (const width of [375, 1280]) {
      test(`WHEN the browser language is English THEN start and end show German date and 24-hour time at ${width}px`, async ({ page }, testInfo) => {
        await mockShellRoutes(page)
        await page.setViewportSize({ width, height: 812 })
        await setupPlannerRoutes(page)
        await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-reason'), (route) =>
          route.fulfill({ json: { id: 'veh-reason', make: 'VW', model: 'Golf', year: 2020, plate: 'DEMO-GW-2Y', customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' } } }),
        )
        const start = '2026-08-21T13:00:00.000Z'
        const end = '2026-08-21T14:30:00.000Z'
        await new AutoCorePage(page, P.page.title).navigate(
          `/workshop/planner?date=2026-08-21&action=create&vehicleId=veh-reason&bayId=${BAY_ID}&start=${start}&end=${end}`,
        )
        const dialog = page.getByRole('dialog')
        await expect(dialog.locator('#planner-start')).toHaveValue('21.08.2026')
        await expect(dialog.locator('#planner-start-time')).toHaveValue('15:00')
        await expect(dialog.locator('#planner-end')).toHaveValue('21.08.2026')
        await expect(dialog.locator('#planner-end-time')).toHaveValue('16:30')
        await testInfo.attach(`aut-2694-planner-german-dates-en-browser-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  })
})

test.describe('AUT-1035: Workshop planner touch drag-and-drop', () => {
  test.use({ hasTouch: true })

  // Fixture dates sit in August 2026: freeze "now" before them (AUT-2062).
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-08-21T04:00:00.000Z'))
  })

  const BAY_1_ID = 'bay-planner-001'
  const BAY_2_ID = 'bay-planner-002'
  const ORDER_ID = 'order-planner-touch-1'

  const touchPlannerPayload = {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: {
      from: '2026-08-21T05:30:00.000Z',
      to: '2026-08-22T05:30:00.000Z',
    },
    bays: [
      createMockBay({ id: BAY_1_ID, name: 'Planner Bay 01', isActive: true, sortOrder: 1 }),
      createMockBay({ id: BAY_2_ID, name: 'Planner Bay 02', isActive: true, sortOrder: 2 }),
      createMockBay({ id: 'bay-planner-003', name: 'Planner Bay 03', isActive: true, sortOrder: 3 }),
      createMockBay({ id: 'bay-planner-004', name: 'Planner Bay 04', isActive: true, sortOrder: 4 }),
      createMockBay({ id: 'bay-planner-005', name: 'Planner Bay 05', isActive: true, sortOrder: 5 }),
      createMockBay({ id: 'bay-planner-006', name: 'Planner Bay 06', isActive: true, sortOrder: 6 }),
    ],
    openings: [
      { weekday: 1, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 2, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 3, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 4, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 6, isClosed: false, openTime: '08:00', closeTime: '12:00' },
      { weekday: 7, isClosed: true, openTime: '07:30', closeTime: '17:00' },
    ],
    holidays: [],
    employeesAway: [],
    bookings: [
      {
        orderId: ORDER_ID,
        orderNumber: 'WO-2026-0301',
        status: 'SCHEDULED',
        occupancyKind: 'BOOKING',
        bayId: BAY_1_ID,
        mechanicId: null,
        mechanicName: null,
        scheduledStartAt: '2026-08-21T06:00:00.000Z',
        scheduledEndAt: '2026-08-21T07:00:00.000Z',
        vehicle: { make: 'VW', model: 'Golf', plate: 'W-301AA' },
        customerName: 'Max Mustermann',
      },
    ],
  }

  async function setupTouchPlanner(page: import('@playwright/test').Page) {
    let rescheduleCalls = 0
    let lastRescheduleBody: Record<string, unknown> | null = null
    const bookings = touchPlannerPayload.bookings.map((booking) => ({ ...booking }))

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          timezone: touchPlannerPayload.timezone,
          slotMinutes: touchPlannerPayload.slotMinutes,
          holidayCountryIso: 'AT',
          holidaySubdivisionCode: null,
          openingHours: touchPlannerPayload.openings,
        }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...touchPlannerPayload, bookings }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mechanics: [], bays: touchPlannerPayload.bays }),
      })
    })

    await page.route(new RegExp(`.*/api/workshop/orders/${ORDER_ID}(\\?.*)?$`), async (route) => {
      if (route.request().method() === 'PATCH') {
        rescheduleCalls += 1
        lastRescheduleBody = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        const nextBayId = (lastRescheduleBody['bayId'] as string | undefined) ?? BAY_2_ID
        const nextStart =
          (lastRescheduleBody['scheduledStartAt'] as string | undefined) ?? '2026-08-21T08:00:00.000Z'
        const nextEnd =
          (lastRescheduleBody['scheduledEndAt'] as string | undefined) ?? '2026-08-21T09:00:00.000Z'
        const booking = bookings.find((entry) => entry.orderId === ORDER_ID)
        if (booking) {
          booking.bayId = nextBayId
          booking.scheduledStartAt = nextStart
          booking.scheduledEndAt = nextEnd
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: ORDER_ID,
            order_number: 'WO-2026-0301',
            status: 'SCHEDULED',
            bay_id: nextBayId,
            scheduled_start_at: nextStart,
            scheduled_end_at: nextEnd,
          }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: ORDER_ID,
          order_number: 'WO-2026-0301',
          status: 'SCHEDULED',
          customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
          vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-301AA' },
          tasks: [],
        }),
      })
    })

    await page.addInitScript(() => {
      window.localStorage.setItem('acp:sidebar-collapsed', 'true')
      window.localStorage.setItem('workshop-planner-view', 'day')
    })

    return {
      getRescheduleCalls: () => rescheduleCalls,
      getLastRescheduleBody: () => lastRescheduleBody,
    }
  }

  test('WHEN a user on a touch device long-presses a scheduled booking and moves it to another bay THEN it reschedules', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const tracker = await setupTouchPlanner(page)
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')

    const booking = page.getByTestId(`planner-booking-${ORDER_ID}`)
    const targetSlot = page.locator(`[data-testid^="planner-slot-${BAY_2_ID}__"]`).nth(0)
    await expect(booking).toBeVisible()
    await expect(targetSlot).toBeVisible()

    const bookingBox = (await booking.boundingBox())!
    const targetBox = (await targetSlot.boundingBox())!
    const startPoint = { x: bookingBox.x + bookingBox.width / 2, y: bookingBox.y + bookingBox.height / 2 }
    const endPoint = { x: targetBox.x + targetBox.width / 2, y: targetBox.y + targetBox.height / 2 }

    const touch = await TouchGestureClient.create(page)
    try {
      await touch.start(startPoint)
      // Wait for 250ms TouchSensor activation (DragOverlay renders a second block with opacity-60).
      await expect(page.getByTestId(`planner-booking-${ORDER_ID}`)).toHaveCount(2, { timeout: 2000 })

      const patchPromise = page.waitForResponse(
        (response) =>
          response.url().includes(`/api/workshop/orders/${ORDER_ID}`) &&
          response.request().method() === 'PATCH',
      )
      await touch.move(startPoint, endPoint, 10)
      await touch.end()
      await patchPromise
    } finally {
      await touch.dispose()
    }

    expect(tracker.getRescheduleCalls()).toBe(1)
    expect(tracker.getLastRescheduleBody()).toMatchObject({ bayId: BAY_2_ID })

    const bay1Row = page
      .locator('div.relative')
      .filter({ has: page.locator(`[data-testid^="planner-slot-${BAY_1_ID}__"]`) })
    const bay2Row = page
      .locator('div.relative')
      .filter({ has: page.locator(`[data-testid^="planner-slot-${BAY_2_ID}__"]`) })
    await expect(bay2Row.getByTestId(`planner-booking-${ORDER_ID}`)).toBeVisible()
    await expect(bay1Row.getByTestId(`planner-booking-${ORDER_ID}`)).toHaveCount(0)
    // Wait for DragOverlay dropAnimation to finish so no ghost block remains in the screenshot.
    await expect(page.getByTestId(`planner-booking-${ORDER_ID}`)).toHaveCount(1)

    await testInfo.attach('aut-1035-planner-touch-longpress-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a user taps a scheduled booking THEN the peek opens the order detail without rescheduling', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const tracker = await setupTouchPlanner(page)
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')

    const booking = page.getByTestId(`planner-booking-${ORDER_ID}`)
    await expect(booking).toBeVisible()

    await booking.tap()
    await page.getByTestId(`planner-peek-open-${ORDER_ID}`).tap()
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
    await expect(page.getByRole('heading', { name: 'WO-2026-0301' })).toBeVisible()
    await expect(page.getByText('Max Mustermann', { exact: true })).toBeVisible()
    expect(tracker.getRescheduleCalls()).toBe(0)
    await testInfo.attach('aut-1035-planner-touch-tap-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a user swipes quickly over the planner without holding THEN it scrolls and does not reschedule', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 500 })
    const tracker = await setupTouchPlanner(page)
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')

    const booking = page.getByTestId(`planner-booking-${ORDER_ID}`)
    await expect(booking).toBeVisible()

    const bookingBox = (await booking.boundingBox())!
    const scrollBefore = await page.evaluate(() => window.scrollY)

    const touch = await TouchGestureClient.create(page)
    try {
      await touch.swipe(
        { x: bookingBox.x + bookingBox.width / 2, y: bookingBox.y + bookingBox.height / 2 },
        { x: bookingBox.x + bookingBox.width / 2, y: bookingBox.y - 220 },
        8,
      )
    } finally {
      await touch.dispose()
    }

    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore)
    expect(tracker.getRescheduleCalls()).toBe(0)
    await testInfo.attach('aut-1035-planner-touch-swipe-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1160: planner Tag/Woche toggle touch targets', () => {
  test('WHEN the planner Tag/Woche toggle is measured at 375 and 390 THEN each option is at least 44 px high without overflow and keeps desktop density at 1280', async ({
    page,
  }, testInfo) => {
    const bay = createMockBay({ id: 'bay-aut1160', name: 'Bay 1', isActive: true, sortOrder: 1 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          timezone: 'Europe/Vienna',
          slotMinutes: 60,
          holidayCountryIso: 'AT',
          holidaySubdivisionCode: null,
          openingHours: [{ weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' }],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          timezone: 'Europe/Vienna',
          slotMinutes: 60,
          range: { from: '2026-08-21T05:30:00.000Z', to: '2026-08-22T05:30:00.000Z' },
          bays: [bay],
          openings: [{ weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' }],
          holidays: [],
          employeesAway: [],
          bookings: [],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mechanics: [], bays: [bay] }),
      }),
    )

    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, P.page.title).navigate('/workshop/planner?date=2026-08-21')

    const dayOption = page.getByRole('radio', { name: P.viewMode.day, exact: true })
    const weekOption = page.getByRole('radio', { name: P.viewMode.week, exact: true })
    await expect(dayOption).toBeVisible()
    await expect(weekOption).toBeVisible()

    for (const option of [dayOption, weekOption]) {
      const box = await option.boundingBox()
      expect(box, 'planner toggle option box at 1280px').toBeTruthy()
      expect(box!.height, 'planner toggle keeps desktop density at 1280px').toBeLessThan(44)
    }
    await testInfo.attach('aut-1160-planner-view-toggle-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    for (const width of PHONE_WIDTHS) {
      await page.setViewportSize({ width, height: 812 })
      await expectNoPageScroll(page)
      for (const option of [dayOption, weekOption]) {
        await option.scrollIntoViewIfNeeded()
        const box = await option.boundingBox()
        expect(box, `planner toggle option box at ${width}px`).toBeTruthy()
        expect(box!.width, `planner toggle option width at ${width}px`).toBeGreaterThanOrEqual(44)
        expect(box!.height, `planner toggle option height at ${width}px`).toBeGreaterThanOrEqual(44)
      }
      if (width === 375) {
        await weekOption.click()
        await expect(weekOption).toHaveAttribute('aria-checked', 'true')
        await testInfo.attach('aut-1160-planner-view-toggle-de-375', {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }
    }
  })
})
