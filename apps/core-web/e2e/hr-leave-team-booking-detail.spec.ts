import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1416: a booked cell of another employee in the team calendar opens the booking detail;
 * admins cancel it there (with confirm), roles without the right see the detail without actions.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'
const BOOKING_ID = '33333333-3333-4333-8333-333333333333'

// The booking is placed on the first two days of whatever month the page requests, so no clock is involved.
function bookingFor(from: string) {
  return {
    id: BOOKING_ID,
    employeeId: OTHER_ID,
    startOn: from,
    endOn: `${from.slice(0, 8)}02`,
    status: 'BOOKED',
    minutesCharged: 1030,
    note: 'Reise',
    employee: { id: OTHER_ID, name: 'Florian Brandl' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

type MockState = { cancelled: boolean; cancelStatus: number; from: string }

async function mockHr(page: Page, state: MockState) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12875,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
  )
  await page.route(new RegExp(`/api/hr/employees/${ME_ID}/work-schedule`), (route) =>
    route.fulfill(json({ current: null, history: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => {
    state.from = new URL(route.request().url()).searchParams.get('from') ?? state.from
    return route.fulfill(json(state.cancelled ? [] : [bookingFor(state.from)]))
  })
  await page.route(new RegExp(`/api/hr/leave/${BOOKING_ID}/cancel`), (route) => {
    if (state.cancelStatus !== 200) {
      return route.fulfill({
        status: state.cancelStatus,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: state.cancelStatus, code: 'HTTP_403', message: 'Forbidden' }),
      })
    }
    state.cancelled = true
    return route.fulfill(json({ ...bookingFor(state.from), status: 'CANCELLED' }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(
      json({
        data: [
          { id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', isActive: true },
          { id: OTHER_ID, name: 'Florian Brandl', role: 'MECHANIC', isActive: true },
        ],
        meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
      }),
    ),
  )
}

const bookedCell = (page: Page, state: MockState) => page.getByTestId(`leave-cell-${OTHER_ID}-${state.from}`)

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-1416: WHEN an admin opens a foreign booked cell and cancels THEN the calendar cell is free again (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const state = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHr(page, state)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    await bookedCell(page, state).scrollIntoViewIfNeeded()
    await expect(bookedCell(page, state)).toBeVisible()
    expect((await bookedCell(page, state).boundingBox())!.height).toBeGreaterThanOrEqual(40)
    await bookedCell(page, state).click()

    const detail = page.getByTestId('leave-booking-details')
    await expect(detail).toContainText('Florian Brandl')
    await expect(detail).toContainText('Reise')
    await testInfo.attach(`hr-leave-team-booking-detail-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Stornieren' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText('Diese Urlaubsbuchung wirklich stornieren?')
    await testInfo.attach(`hr-leave-team-booking-cancel-confirm-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.getByRole('button', { name: 'Stornieren' }).click()

    await expect(detail).toBeHidden()
    await expect(bookedCell(page, state)).not.toContainText('Gebucht')
    await testInfo.attach(`hr-leave-team-booking-cancelled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1416: WHEN the cancel request fails THEN an error toast shows and the booking stays', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state = { cancelled: false, cancelStatus: 403, from: '' }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).click()
  await page.getByRole('button', { name: 'Stornieren' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).click()

  await expect(page.locator('[data-sonner-toast]')).toBeVisible()
  await expect(bookedCell(page, state)).toContainText('Gebucht')
  await testInfo.attach('hr-leave-team-booking-cancel-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1416: WHEN a role without the right opens a foreign booked cell THEN the detail has no cancel action', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).click()
  await expect(page.getByTestId('leave-booking-details')).toContainText('Florian Brandl')
  await expect(page.getByRole('button', { name: 'Stornieren' })).toHaveCount(0)
  await testInfo.attach('hr-leave-team-booking-detail-readonly-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
