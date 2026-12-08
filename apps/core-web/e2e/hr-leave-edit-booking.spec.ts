import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1417: admins edit end/note of a booked leave in the detail sheet; roles without hr.leave.update get no edit button. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'
const BOOKING_ID = '33333333-3333-4333-8333-333333333333'

type MockState = { from: string; endDay: string; note: string; patchStatus: number; patchBody: unknown }

function booking(state: MockState) {
  return {
    id: BOOKING_ID,
    employeeId: OTHER_ID,
    startOn: state.from,
    endOn: `${state.from.slice(0, 8)}${state.endDay}`,
    status: 'BOOKED',
    minutesCharged: 1030,
    note: state.note,
    employee: { id: OTHER_ID, name: 'Florian Brandl' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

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
  await page.route(new RegExp(`/api/hr/employees/${ME_ID}/work-schedule`), (route) => route.fulfill(json({ current: null, history: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => {
    state.from = new URL(route.request().url()).searchParams.get('from') ?? state.from
    return route.fulfill(json([booking(state)]))
  })
  await page.route(new RegExp(`/api/hr/leave/${BOOKING_ID}$`), (route) => {
    if (state.patchStatus !== 200) {
      return route.fulfill({ status: state.patchStatus, contentType: 'application/json', body: JSON.stringify(state.patchBody) })
    }
    const data = route.request().postDataJSON() as { endOn: string; note: string }
    state.endDay = data.endOn.slice(8)
    state.note = data.note
    return route.fulfill(json(booking(state)))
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

const newState = (): MockState => ({ from: '', endDay: '02', note: 'Reise', patchStatus: 200, patchBody: {} })
const cell = (page: Page, state: MockState, day: string) => page.getByTestId(`leave-cell-${OTHER_ID}-${state.from.slice(0, 8)}${day}`)

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-1417: WHEN an admin extends a booking by one day THEN the calendar shows the new day (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const state = newState()
    await mockHr(page, state)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    await cell(page, state, '01').scrollIntoViewIfNeeded()
    await cell(page, state, '01').click()
    const edit = page.getByRole('button', { name: 'Bearbeiten' })
    await expect(edit).toBeVisible()
    expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(width < 640 ? 44 : 30)
    await edit.click()
    await expect(page.getByTestId('leave-booking-edit-form')).toBeVisible()
    await testInfo.attach(`hr-leave-edit-form-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await page.locator('#leave-edit-end').fill(`${state.from.slice(0, 8)}03`)
    await page.locator('#leave-edit-note').fill('Verlängert')
    await page.getByRole('button', { name: 'Speichern' }).click()

    await expect(page.getByTestId('leave-booking-edit-form')).toBeHidden()
    await cell(page, state, '03').scrollIntoViewIfNeeded()
    await expect(cell(page, state, '03')).toContainText('Gebucht')
    await testInfo.attach(`hr-leave-edit-saved-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1417: WHEN the update is rejected THEN the error shows and the form stays open', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state = newState()
  state.patchStatus = 400
  state.patchBody = { statusCode: 400, code: 'LEAVE_END_BEFORE_START', params: {} }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await cell(page, state, '01').click()
  await page.getByRole('button', { name: 'Bearbeiten' }).click()
  await page.getByRole('button', { name: 'Speichern' }).click()

  await expect(page.getByRole('alert')).toContainText('Ende liegt vor Beginn.')
  await expect(page.getByTestId('leave-booking-edit-form')).toBeVisible()
  await testInfo.attach('hr-leave-edit-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1417: WHEN a role without hr.leave.update opens the detail THEN there is no edit button', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  const state = newState()
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await cell(page, state, '01').click()
  await expect(page.getByTestId('leave-booking-details')).toContainText('Florian Brandl')
  await expect(page.getByRole('button', { name: 'Bearbeiten' })).toHaveCount(0)
  await testInfo.attach('hr-leave-edit-hidden-sales-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
