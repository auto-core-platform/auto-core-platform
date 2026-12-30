import { test, expect, type Page } from './fixtures/test'
import type { PlannerBooking } from '../src/api/workshop'
import { mockRescheduleNoticeStatus } from './helpers/reschedule-notice-status'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockBay } from './utils/mock-factories'

const P = DE_WORKSHOP.planner
const BAY = createMockBay({ id: 'bay-stale-001', name: 'Stale Bay 01', isActive: true, sortOrder: 1 })
const OTHER_BAY = createMockBay({ id: 'bay-stale-002', name: 'Stale Bay 02', isActive: true, sortOrder: 2 })
const MONDAY = '2026-08-17'
const ORDER_PATH = '/api/workshop/orders/0011'
const OPENINGS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: '17:00' }))

const at = (time: string) => `${MONDAY}T${time}:00.000Z`

/** A planner whose server refuses a move that was made from an outdated view, like the API does (AUT-4121). */
async function openPlanner(page: Page) {
  await page.clock.setFixedTime(new Date(at('04:00')))
  const booking = {
    orderId: '0011',
    orderNumber: 'WO-2026-0011',
    bayId: BAY.id,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    scheduledStartAt: at('06:00'),
    scheduledEndAt: at('07:30'),
    customer: { id: 'cust-1', displayName: 'Susi Sorglos' },
    vehicle: { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-0011A' },
  } as PlannerBooking
  const planner = {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: { from: at('05:30'), to: '2026-08-18T05:30:00.000Z' },
    bays: [BAY, OTHER_BAY],
    openings: OPENINGS,
    holidays: [],
    employeesAway: [],
    onlineRequests: [],
    bookings: [booking],
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill({
      json: { timezone: planner.timezone, slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: OPENINGS },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill({ json: planner }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [], bays: planner.bays } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), async (route) => {
    // "Kunde informieren" reads the order for its promised pickup (AUT-4146).
    if (route.request().method() === 'GET') return route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
    const body = route.request().postDataJSON() as Record<string, string>
    const stale =
      body.expectedBayId !== booking.bayId ||
      body.expectedScheduledStartAt !== booking.scheduledStartAt ||
      body.expectedScheduledEndAt !== booking.scheduledEndAt
    if (stale) {
      return route.fulfill({
        status: 409,
        json: {
          statusCode: 409,
          code: 'WORKSHOP_SCHEDULE_CHANGED',
          orderNumber: booking.orderNumber,
          bayId: booking.bayId,
          startAt: booking.scheduledStartAt,
          endAt: booking.scheduledEndAt,
        },
      })
    }
    Object.assign(booking, { bayId: body.bayId, scheduledStartAt: body.scheduledStartAt, scheduledEndAt: body.scheduledEndAt })
    return route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
  })
  await mockRescheduleNoticeStatus(page, '0011')
  await page.addInitScript(() => {
    window.localStorage.setItem('workshop-planner-view', 'day')
    window.localStorage.setItem('acp:sidebar-collapsed', 'true')
  })
  await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${MONDAY}`)
  await expect(page.getByTestId('planner-booking-0011')).toBeVisible()

  /** The colleague's change through the API: this browser does not hear about it. */
  return (change: Partial<PlannerBooking>) => Object.assign(booking, change)
}

function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('response', (response) => {
    const { pathname } = new URL(response.url())
    // The 409 of the stale move is the behaviour under test.
    if (response.status() >= 400 && response.status() !== 409 && pathname.startsWith('/api/workshop')) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}

async function dragTo(page: Page, bayId: string, startIso: string) {
  const card = await page.getByTestId('planner-booking-0011').boundingBox()
  const slot = await page.getByTestId(`planner-slot-${bayId}__${startIso}`).boundingBox()
  if (!card || !slot) throw new Error('Expected a visible card and slot')
  await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2)
  await page.mouse.down()
  await page.mouse.move(slot.x + slot.width / 2, slot.y + slot.height / 2, { steps: 12 })
  await page.mouse.up()
}

/** The card starts in the slot the colleague moved it to (the planner shows the server's state). */
async function expectCardAtColleagueSlot(page: Page, change = COLLEAGUE) {
  const slot = page.getByTestId(`planner-slot-${change.bayId}__${change.scheduledStartAt}`)
  await expect
    .poll(async () => {
      const [card, target] = await Promise.all([page.getByTestId('planner-booking-0011').boundingBox(), slot.boundingBox()])
      if (!card || !target) return false
      // Time runs from left to right: same left edge as the slot, inside the bay's row.
      return Math.abs(card.x - target.x) < 5 && card.y >= target.y - 2 && card.y <= target.y + target.height
    })
    .toBe(true)
}

async function expectToast(page: Page, text: string | RegExp) {
  const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: text })
  await expect(toast).toBeVisible()
  // On a narrow screen the grid scrolls sideways: show the card at its current slot.
  await page.getByTestId('planner-booking-0011').scrollIntoViewIfNeeded()
  await expect.poll(() => toast.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
}

const MOVED_BY_COLLEAGUE = /Inzwischen auf Stale Bay 02, .*17\. Aug\. 2026 12:30–14:30 verschoben/
/** A second, different change, so the Undo evidence shows its own state. */
const COLLEAGUE_LATER = { bayId: BAY.id, scheduledStartAt: at('12:30'), scheduledEndAt: at('14:30') }
const COLLEAGUE = { bayId: OTHER_BAY.id, scheduledStartAt: at('10:30'), scheduledEndAt: at('12:30') }

test.describe('AUT-4121: a move from an outdated planner view does not overwrite a colleague', () => {
  test('WHEN a colleague moved the appointment first THEN my drag is refused and the planner shows theirs', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const errors = collectErrors(page)
    const colleague = await openPlanner(page)
    colleague(COLLEAGUE)

    await dragTo(page, BAY.id, at('08:30'))

    await expectCardAtColleagueSlot(page)
    await expectToast(page, MOVED_BY_COLLEAGUE)
    await testInfo.attach('aut-4121-stale-drag-current-slot-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN a colleague moved it after my drag THEN Undo keeps their change', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const errors = collectErrors(page)
    const colleague = await openPlanner(page)
    await dragTo(page, BAY.id, at('08:30'))
    // The move opens "Kunde informieren"; closing it leaves the toast with Undo.
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const undo = page.getByRole('button', { name: P.page.undo })
    await expect(undo).toBeVisible()
    colleague(COLLEAGUE_LATER)

    await undo.click()

    await expectCardAtColleagueSlot(page, COLLEAGUE_LATER)
    await expect(page.getByText(P.page.rescheduleUndone)).toHaveCount(0)
    await expectToast(page, /Inzwischen auf Stale Bay 01, .*17\. Aug\. 2026 14:30–16:30 verschoben/)
    await testInfo.attach('aut-4121-stale-undo-keeps-colleague-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN a colleague moved it first THEN extending from a 375px view is refused', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectErrors(page)
    const colleague = await openPlanner(page)
    colleague(COLLEAGUE)

    await page.getByTestId('planner-extend-0011').click()
    await page.getByRole('menuitem', { name: '+1 Std' }).click()

    await expectCardAtColleagueSlot(page)
    await expectToast(page, MOVED_BY_COLLEAGUE)
    await testInfo.attach('aut-4121-stale-extend-current-slot-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
