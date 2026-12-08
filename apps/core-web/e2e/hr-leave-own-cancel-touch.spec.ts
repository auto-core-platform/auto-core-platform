import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1418: own future leave can be cancelled without a right click: "…" menu in the row and the button
 * in the detail, reachable on a touch tablet (768px) with 44px targets.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const BOOKING_ID = '33333333-3333-4333-8333-333333333333'

test.use({ hasTouch: true, viewport: { width: 768, height: 1024 } })

function isoDaysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

type MockState = { cancelled: boolean; cancelStatus: number; empty: boolean }

function ownBooking(status: string) {
  return {
    id: BOOKING_ID,
    employeeId: ME_ID,
    startOn: isoDaysFromNow(14),
    endOn: isoDaysFromNow(16),
    status,
    minutesCharged: 1030,
    note: 'Reise',
    employee: { id: ME_ID, name: 'Werner Leiter' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

async function mockHr(page: Page, state: MockState) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({
      employee: { id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
      clockState: 'CLOCKED_OUT',
      remainingLeaveMinutes: 12875,
      timezone: 'Europe/Vienna',
    })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) => {
    const bookings = state.empty ? [] : [ownBooking(state.cancelled ? 'CANCELLED' : 'BOOKED')]
    return route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings }))
  })
  await page.route(new RegExp(`/api/hr/employees/${ME_ID}/work-schedule`), (route) => route.fulfill(json({ current: null, history: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(new RegExp(`/api/hr/leave/${BOOKING_ID}/cancel`), (route) => {
    if (state.cancelStatus !== 200) {
      return route.fulfill({
        status: state.cancelStatus,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: state.cancelStatus, code: 'HTTP_403', message: 'Forbidden' }),
      })
    }
    state.cancelled = true
    return route.fulfill(json(ownBooking('CANCELLED')))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({
      data: [{ id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', isActive: true }],
      meta: { total: 1, page: 1, limit: 100, pageCount: 1 },
    })),
  )
}

const myLeaveSection = (page: Page) => page.locator('section[aria-labelledby=my-leave-heading]')

test('AUT-1418: WHEN a row is tapped on a touch tablet THEN the detail offers a 44px "Stornieren" that cancels', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 200, empty: false }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await myLeaveSection(page).locator('tbody tr').first().tap()
  const detail = page.getByTestId('leave-booking-details')
  await expect(detail).toContainText('Reise')
  const cancel = page.getByRole('button', { name: 'Stornieren' })
  expect((await cancel.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await testInfo.attach('hr-leave-own-detail-cancel-de-768', { body: await page.screenshot(), contentType: 'image/png' })

  await cancel.tap()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).tap()
  await expect(detail).toBeHidden()
  await expect(myLeaveSection(page)).toContainText('Storniert')
  await testInfo.attach('hr-leave-own-detail-cancelled-de-768', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1418: WHEN the row "…" menu is tapped THEN "Stornieren" is reachable without right click', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 200, empty: false }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  const trigger = myLeaveSection(page).locator('tbody tr').first().getByRole('button', { name: 'Aktionen' })
  expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await trigger.tap()
  await expect(page.getByRole('menuitem', { name: 'Stornieren' })).toBeVisible()
  await testInfo.attach('hr-leave-own-row-menu-de-768', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByRole('menuitem', { name: 'Stornieren' }).tap()
  await expect(page.getByRole('alertdialog')).toContainText('Diese Urlaubsbuchung wirklich stornieren?')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).tap()
  await expect(myLeaveSection(page)).toContainText('Storniert')
  await expect(myLeaveSection(page).locator('tbody tr').first().getByRole('button', { name: 'Aktionen' })).toHaveCount(0)
})

test('AUT-1418: WHEN the cancel request fails THEN an error toast shows and the booking stays', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 403, empty: false }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await myLeaveSection(page).locator('tbody tr').first().getByRole('button', { name: 'Aktionen' }).tap()
  await page.getByRole('menuitem', { name: 'Stornieren' }).tap()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).tap()
  await expect(page.locator('[data-sonner-toast]')).toContainText('Sie haben keine Berechtigung für diese Aktion.')
  await expect(myLeaveSection(page)).toContainText('Gebucht')
  await testInfo.attach('hr-leave-own-cancel-error-de-768', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1418: WHEN there is no booking THEN the empty table shows no row menu', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 200, empty: true }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await expect(myLeaveSection(page).locator('tbody tr')).toHaveCount(1)
  await expect(myLeaveSection(page).getByRole('button', { name: 'Aktionen' })).toHaveCount(0)
  await testInfo.attach('hr-leave-own-empty-de-768', { body: await page.screenshot(), contentType: 'image/png' })
})
