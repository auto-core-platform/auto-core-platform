import { test, expect, type Locator, type Page } from './fixtures/test'
import type { PlannerBooking } from '../src/api/workshop'
import { mockRescheduleNoticeStatus } from './helpers/reschedule-notice-status'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockBay } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

const BAY = createMockBay({ id: 'bay-sched-001', name: 'Sched Bay 01', isActive: true, sortOrder: 1 })
const MONDAY = '2026-08-17'
const ORDER_PATH = '/api/workshop/orders/0021'
const OPENINGS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: '17:00' }))

// A planned appointment that already carries work (task with a labor line): the API keeps it SCHEDULED.
const SCHEDULED_WITH_WORK = {
  orderId: '0021',
  orderNumber: 'WO-2026-0021',
  bayId: BAY.id,
  status: 'SCHEDULED',
  occupancyKind: 'BOOKING',
  scheduledStartAt: `${MONDAY}T05:30:00.000Z`,
  scheduledEndAt: `${MONDAY}T07:00:00.000Z`,
  customer: { id: 'cust-1', displayName: 'Susi Sorglos' },
  vehicle: { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-0021A' },
} as PlannerBooking

async function dragCard(page: Page, card: Locator, target: Locator) {
  const [source, destination] = await Promise.all([card.boundingBox(), target.boundingBox()])
  if (!source || !destination) throw new Error('Expected visible planner elements')
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(destination.x + destination.width / 2, destination.y + destination.height / 2, { steps: 12 })
  await page.mouse.up()
}

test.describe('AUT-2408: scheduled appointment with work stays plannable', () => {
  test('WHEN a SCHEDULED appointment with work is dragged THEN the planner moves it, and the board shows no missed start', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const errors = trackErrors(page)
    // Between the planned start (10:00Z on the board card) and its end, so a missed-start label would show for INTAKE.
    await page.clock.setFixedTime(new Date('2026-08-17T11:00:00.000Z'))
    const planner = {
      timezone: 'Europe/Vienna',
      slotMinutes: 60,
      range: { from: `${MONDAY}T05:30:00.000Z`, to: '2026-08-18T05:30:00.000Z' },
      bays: [BAY],
      openings: OPENINGS,
      holidays: [],
      employeesAway: [],
      onlineRequests: [],
      bookings: [SCHEDULED_WITH_WORK],
    }
    await mockRescheduleNoticeStatus(page, '0021')
    for (const url of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(url), (route) => route.fulfill({ json: [] }))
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
    await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), (route) =>
      route.fulfill({ json: { id: '0021', status: 'SCHEDULED' } }),
    )
    await page.addInitScript(() => {
      window.localStorage.setItem('workshop-planner-view', 'day')
      window.localStorage.setItem('acp:sidebar-collapsed', 'true')
    })
    await new AutoCorePage(page, DE_WORKSHOP.planner.page.title).navigate(`/workshop/planner?date=${MONDAY}`)

    const card = page.getByTestId('planner-booking-0021')
    await expect(card).toBeVisible()
    const patch = page.waitForRequest((request) => new URL(request.url()).pathname === ORDER_PATH && request.method() === 'PATCH')

    await dragCard(page, card, page.getByTestId(`planner-slot-${BAY.id}__${MONDAY}T12:30:00.000Z`))

    expect((await patch).postDataJSON()).toMatchObject({ bayId: BAY.id })
    await expect(page.getByTestId('planner-booking-0021')).toHaveCount(1)
    await testInfo.attach('aut-2408-scheduled-with-work-dragged-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({
        json: {
          data: [
            {
              id: '0021',
              orderNumber: 'WO-2026-0021',
              status: 'SCHEDULED',
              customer: { id: 'cust-1', type: 'PRIVATE', firstName: 'Susi', lastName: 'Sorglos', companyName: null },
              vehicle: { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-0021A' },
              mechanicId: null,
              bayId: BAY.id,
              stagingLocationId: null,
              partsStatus: 'NO_PARTS',
              tasks: [{ id: 't1', title: 'Kupplung', status: 'NOT_STARTED', lineItems: [] }],
              scheduledStartAt: '2026-08-17T10:00:00.000Z',
              scheduledEndAt: '2026-08-17T14:00:00.000Z',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
        },
      }),
    )
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
    await expect(page.getByTestId('workshop-order-card-0021')).toBeVisible()
    await expect(page.getByText(/verpasst/i)).toHaveCount(0)
    await testInfo.attach('aut-2408-board-scheduled-no-missed-start-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    expect(errors).toEqual([])
  })
})
