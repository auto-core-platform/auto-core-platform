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

const PALETTE_INPUT = 'Teile, Kunden, Fahrzeuge, Aufträge oder Befehle suchen'
const REMAINING_BEFORE = 12875
const REMAINING_AFTER = REMAINING_BEFORE + 1030

/** Console errors, uncaught page errors and failed HR/employee responses of the flow (failed loads of unmocked shell calls are not part of it). */
function trackErrors(page: Page): string[] {
  const errors: string[] = []
  const isFlowUrl = (url: string) => /\/api\/(hr|employees)/.test(url)
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // "Failed to load resource" for unmocked shell calls is not part of the flow; every other console error is.
    const isResourceNoise = message.text().startsWith('Failed to load resource') && !isFlowUrl(message.location().url)
    if (!isResourceNoise) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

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
        remainingLeaveMinutes: state.cancelled ? REMAINING_AFTER : REMAINING_BEFORE,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: state.cancelled ? REMAINING_AFTER : REMAINING_BEFORE, bookings: [] })),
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

/** Below lg the calendar shows one week (AUT-1431): page back to the week that holds the booking. */
async function showBookedWeek(page: Page, state: MockState) {
  await expect(page.getByTestId('team-leave-week-range')).toBeVisible()
  await expect(page.getByText('Florian Brandl').first()).toBeVisible()
  const previousWeek = page.getByRole('button', { name: 'Vorherige Woche' })
  while ((await previousWeek.count()) > 0 && (await previousWeek.isEnabled()) && !(await bookedCell(page, state).count())) {
    await previousWeek.click()
  }
}

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-1416: WHEN an admin opens a foreign booked cell and cancels THEN the calendar cell is free again (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const state = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHr(page, state)
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')
    await expect(page.getByTitle(`Rest: ${REMAINING_BEFORE} Min.`)).toBeVisible()

    if (width < 1024) await showBookedWeek(page, state)
    await bookedCell(page, state).scrollIntoViewIfNeeded()
    await expect(bookedCell(page, state)).toBeVisible()
    expect((await bookedCell(page, state).boundingBox())!.height).toBe(44)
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
    await expect(page.getByTitle(`Rest: ${REMAINING_AFTER} Min.`)).toBeVisible()
    expect(errors).toEqual([])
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

  await expect(page.locator('[data-sonner-toast]')).toContainText('Sie haben keine Berechtigung für diese Aktion.')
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

test('AUT-1416: WHEN a booked cell is focused and Enter is pressed THEN the detail opens', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).focus()
  await page.keyboard.press('Enter')

  await expect(page.getByTestId('leave-booking-details')).toContainText('Florian Brandl')
})

test('AUT-1416: WHEN the detail of a foreign booking is open THEN Cmd+K offers cancel for a manager only', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).click()
  await expect(page.getByTestId('leave-booking-details')).toBeVisible()
  await page.keyboard.press('Control+k')
  const paletteInput = page.getByRole('combobox', { name: PALETTE_INPUT })
  await expect(paletteInput).toBeVisible()
  const palette = page.getByRole('dialog').filter({ has: paletteInput })
  const cancelItem = palette.locator('[data-action-id="hrLeave.cancel"]')
  await expect(cancelItem).toBeVisible()
  await testInfo.attach('hr-leave-team-booking-palette-cancel-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await cancelItem.click()
  await expect(page.getByRole('alertdialog')).toContainText('Diese Urlaubsbuchung wirklich stornieren?')
})

test('AUT-1416: WHEN a role without the right has the detail open THEN Cmd+K offers no cancel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHr(page, state)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).click()
  await expect(page.getByTestId('leave-booking-details')).toBeVisible()
  await page.keyboard.press('Control+k')
  const paletteInput = page.getByRole('combobox', { name: PALETTE_INPUT })
  await expect(paletteInput).toBeVisible()
  const palette = page.getByRole('dialog').filter({ has: paletteInput })
  await expect(palette.locator('[data-action-id]').first()).toBeVisible()
  await expect(palette.locator('[data-action-id="hrLeave.cancel"]')).toHaveCount(0)
})
