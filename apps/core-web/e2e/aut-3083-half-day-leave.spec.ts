import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockEmployee } from './utils/mock-factories'
import { mockPlannerApi } from './utils/planner-mocks'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

test.describe('AUT-3083: Half-day leave in planner, capacity and board', () => {
  test.use({ timezoneId: 'Europe/Vienna' })

  const openings = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    isClosed: weekday === 7,
    openTime: weekday === 7 ? null : '07:30',
    closeTime: weekday === 7 ? null : '16:30',
    breakStart: weekday === 7 ? null : '12:00',
    breakEnd: weekday === 7 ? null : '12:30',
  }))

  for (const width of [1280, 375]) {
    test(`WHEN mechanic has morning leave THEN planner names Vormittag and only flags morning orders at ${width}px`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await mockPlannerApi(page, {
        viewMode: 'day',
        bays: [{ id: 'bay-1', name: 'Hebebühne 1', kind: 'LIFT', sortOrder: 1, isActive: true }],
        mechanics: [
          { id: 'mech-lukas', name: 'Lukas Hofer' },
          { id: 'mech-petra', name: 'Petra Zach' },
        ],
        planner: {
          timezone: 'Europe/Vienna',
          slotMinutes: 60,
          range: { from: '2026-12-21T00:00:00.000Z', to: '2026-12-22T00:00:00.000Z' },
          bays: [{ id: 'bay-1', name: 'Hebebühne 1', kind: 'LIFT', sortOrder: 1, isActive: true }],
          openings,
          holidays: [],
          employeesAway: [
            {
              employeeId: 'mech-petra',
              name: 'Petra Zach',
              startOn: '2026-12-21',
              endOn: '2026-12-21',
              leaveId: 'leave-petra',
              dayPart: 'FULL',
            },
            {
              employeeId: 'mech-lukas',
              name: 'Lukas Hofer',
              startOn: '2026-12-21',
              endOn: '2026-12-21',
              leaveId: 'leave-lukas',
              dayPart: 'MORNING',
            },
          ],
          bookings: [
            {
              orderId: 'order-afternoon',
              orderNumber: 'WO-2026-0062',
              status: 'SCHEDULED',
              occupancyKind: 'BOOKING',
              bayId: 'bay-1',
              mechanicId: 'mech-lukas',
              mechanicName: 'Lukas Hofer',
              scheduledStartAt: '2026-12-21T13:00:00.000Z',
              scheduledEndAt: '2026-12-21T15:00:00.000Z',
              customer: { id: 'c1', displayName: 'Max Muster' },
              vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2021, plate: 'W-100AA' },
            },
            {
              orderId: 'order-morning',
              orderNumber: 'WO-2026-0063',
              status: 'SCHEDULED',
              occupancyKind: 'BOOKING',
              bayId: 'bay-1',
              mechanicId: 'mech-lukas',
              mechanicName: 'Lukas Hofer',
              scheduledStartAt: '2026-12-21T08:00:00.000Z',
              scheduledEndAt: '2026-12-21T10:00:00.000Z',
              customer: { id: 'c2', displayName: 'Anna Test' },
              vehicle: { id: 'v2', make: 'Audi', model: 'A4', year: 2022, plate: 'W-200BB' },
            },
          ],
          onlineRequests: [],
          unassignedOrders: [],
          unassignedTotal: 0,
        } as never,
      })

      await new AutoCorePage(page, DE_WORKSHOP.planner.page.title).navigate('/workshop/planner?date=2026-12-21')

      const awayBar = page.getByTestId('planner-away-bar')
      await expect(awayBar).toContainText('Petra Zach, Lukas Hofer (Vormittag)')
      await expect(page.getByTestId('planner-away-filter')).toContainText('1 Auftrag betroffen')

      const afternoonCard = page.getByTestId('planner-booking-order-afternoon')
      await expect(afternoonCard).toBeVisible()
      await expect(afternoonCard).not.toContainText('Abwesend')

      const morningCard = page.getByTestId('planner-booking-order-morning')
      await expect(morningCard).toContainText('Abwesend')

      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-3083-planner-half-day-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`WHEN mechanic has morning leave THEN capacity shows 21.25h and half-day cell at ${width}px`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill({ json: { data: [] } }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), (route) => {
        const weekDates = [
          '2026-12-21',
          '2026-12-22',
          '2026-12-23',
          '2026-12-24',
          '2026-12-25',
          '2026-12-26',
          '2026-12-27',
        ]
        return route.fulfill({
          json: {
            timezone: 'Europe/Vienna',
            today: '2026-12-21',
            weekStart: '2026-12-21',
            days: weekDates.map((date, idx) => ({
              date,
              isClosed: idx === 6,
              openTime: idx === 6 ? null : '07:30',
              closeTime: idx === 6 ? null : '16:30',
              capacityHours: idx === 6 ? 0 : 8.5,
              bookedHours: idx === 0 ? 2 : 0,
              availableHours: idx === 0 ? 21.25 : idx === 6 ? 0 : 25.5,
              freeHours: idx === 0 ? 19.25 : idx === 6 ? 0 : 25.5,
              utilizationPercent: idx === 0 ? 9.4 : idx === 6 ? null : 0,
              holidayName: null,
              isOverbooked: false,
              mechanicCount: 3,
              presentMechanicCount: idx === 6 ? 0 : 3,
              absentMechanicNames: idx === 0 ? ['Lukas Hofer'] : [],
              absentMechanics: idx === 0 ? [{ name: 'Lukas Hofer', dayPart: 'MORNING' }] : [],
            })),
            totals: { availableHours: 148.75, bookedHours: 2, freeHours: 146.75, utilizationPercent: 1.3 },
            bays: [
              {
                id: 'bay-1',
                name: 'Hebebühne 1',
                kind: 'LIFT',
                sortOrder: 1,
                isActive: true,
                days: weekDates.map((date, idx) => ({
                  date,
                  capacityHours: idx === 6 ? 0 : 8.5,
                  bookedHours: idx === 0 ? 2 : 0,
                  freeHours: idx === 6 ? 0 : idx === 0 ? 6.5 : 8.5,
                  isOverbooked: false,
                  orders: [],
                })),
              },
            ],
            unassigned: weekDates.map((date) => ({
              date,
              capacityHours: 0,
              bookedHours: 0,
              freeHours: 0,
              isOverbooked: false,
              orders: [],
            })),
            mechanics: [
              {
                id: 'mech-lukas',
                name: 'Lukas Hofer',
                days: weekDates.map((date, idx) => ({
                  date,
                  capacityHours: idx === 0 ? 4.25 : idx === 6 ? 0 : 8.5,
                  bookedHours: idx === 0 ? 2 : 0,
                  freeHours: idx === 0 ? 2.25 : idx === 6 ? 0 : 8.5,
                  isOverbooked: false,
                  absence: idx === 0 ? 'LEAVE' : null,
                  absenceDayPart: idx === 0 ? 'MORNING' : null,
                  orders:
                    idx === 0
                      ? [
                          {
                            orderId: 'order-afternoon',
                            orderNumber: 'WO-2026-0062',
                            status: 'SCHEDULED',
                            occupancyKind: 'BOOKING',
                            plate: 'W-100AA',
                            vehicleLabel: 'VW Golf',
                            customerName: 'Max Muster',
                            mechanicName: 'Lukas Hofer',
                            taskTitles: ['Inspektion'],
                            plannedLaborHours: 2,
                            plannedHoursSource: 'POSITIONS',
                            dayIndex: 1,
                            dayCount: 1,
                            scheduledStartAt: '2026-12-21T13:00:00.000Z',
                            carriedOverFrom: null,
                          },
                        ]
                      : [],
                })),
              },
            ],
            unassignedMechanic: weekDates.map((date) => ({
              date,
              capacityHours: 0,
              bookedHours: 0,
              freeHours: 0,
              isOverbooked: false,
              orders: [],
            })),
          },
        })
      })

      await new AutoCorePage(page, DE_WORKSHOP.capacity.page.title).navigate('/workshop/capacity?weekStart=2026-12-21&view=mechanic')

      await expect(page.getByTestId('capacity-day-staffing').first()).toContainText('21,25 h verfügbar')
      await expect(page.getByText('Urlaub (Vormittag)')).toBeVisible()
      await expect(page.getByText('2 h / 4,25 h')).toBeVisible()
      await expect(page.getByText('2,25 h frei')).toBeVisible()

      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-3083-capacity-half-day-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN mechanic has morning leave THEN workshop board shows Abwesend bis date (Vormittag)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.clock.setFixedTime(new Date('2026-12-21T08:00:00.000Z'))
    await page.addInitScript(() => window.localStorage.setItem('workshop-board-view-mode', 'mechanic'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({
        json: {
          mechanics: [
            {
              ...createMockEmployee({ id: 'mech-lukas', name: 'Lukas Hofer', role: 'MECHANIC', isActive: true, sortOrder: 1 }),
              presenceStatus: 'ON_LEAVE',
              presentSince: null,
              leaveUntil: '2026-12-21',
              leaveDayPart: 'MORNING',
            },
          ],
          bays: [],
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/reassign'), (route) =>
      route.fulfill({ json: { mechanicName: 'Lukas Hofer', leaveUntil: '2026-12-21', orders: [], candidates: [] } }),
    )

    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const presence = page.getByTestId('board-column-mech-lukas').getByTestId('board-column-presence')
    await expect(presence).toHaveText('Abwesend bis 21.12. (Vormittag)')
    expect(errors).toEqual([])
    await testInfo.attach('aut-3083-board-half-day-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
