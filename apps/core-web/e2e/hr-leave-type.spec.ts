import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { json, leaveBooking, mockBookablePreview, mockEmptyPlanner, mockHrLeave, openTeamLeave, OTHER_ID, trackErrors, type HrLeaveMockState } from './fixtures/hr-leave'

/** AUT-1433: a booking has a type; only Urlaub reduces leave, the calendar shows the type, others see sick leave only as "Abwesend". */

// tap() instead of click(): the confirmation slides in over the spot of the booking button, and a toast that meets a resting
// mouse pointer stays open until the pointer moves.
test.use({ hasTouch: true })

const bookedCell = (page: Page, state: HrLeaveMockState) => page.getByTestId(`leave-cell-${OTHER_ID}-${state.from}`)

async function showBookedWeek(page: Page, state: HrLeaveMockState) {
  await expect(page.getByTestId('team-leave-week-range')).toBeVisible()
  const previousWeek = page.getByRole('button', { name: 'Vorherige Woche' })
  while ((await previousWeek.count()) > 0 && (await previousWeek.isEnabled()) && !(await bookedCell(page, state).count())) {
    await previousWeek.tap()
  }
}

/** The label must be readable in full: no clipping of the short type text. */
async function expectLabelFits(page: Page, state: HrLeaveMockState, label: string) {
  const cell = bookedCell(page, state)
  await expect(cell).toContainText(label)
  const barLabel = cell.getByTestId(new RegExp(`^leave-bar-label-`))
  const text = (await barLabel.count()) ? barLabel : cell.locator('span').first()
  expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
}

async function setup(page: Page, width: number, leaveType: string): Promise<{ state: HrLeaveMockState; posted: Array<Record<string, unknown>> }> {
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '', leaveType }
  const posted: Array<Record<string, unknown>> = []
  await mockHrLeave(page, state, 'team')
  await mockEmptyPlanner(page)
  await mockBookablePreview(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataJSON() as Record<string, unknown>
    posted.push(body)
    return route.fulfill({ ...json({ ...leaveBooking('team', String(body.startOn)), ...body }), status: 201 })
  })
  await page.setViewportSize({ width, height: 812 })
  return { state, posted }
}

for (const width of [1280, 375]) {
  test(`AUT-1433: WHEN a manager books Krankenstand THEN the request carries the type, no leave balance preview shows and the calendar says Krankenstand (${width}px)`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { state, posted } = await setup(page, width, 'SICK')
    await openTeamLeave(page, state)

    await page.getByRole('button', { name: '+ Urlaub' }).first().tap()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Mitarbeiter').selectOption(OTHER_ID)
    await dialog.getByRole('textbox', { name: 'Beginn', exact: true }).fill('2027-01-11')
    await dialog.getByRole('textbox', { name: 'Ende', exact: true }).fill('2027-01-15')
    await expect(dialog.getByTestId('leave-preview')).toBeVisible()
    await dialog.getByLabel('Art').selectOption('SICK')
    await expect(dialog.getByText('Zieht keinen Urlaub ab.')).toBeVisible()
    await expect(dialog.getByTestId('leave-preview')).toHaveCount(0)
    expect((await dialog.getByLabel('Art').boundingBox())!.height).toBeGreaterThanOrEqual(40)
    await testInfo.attach(`hr-leave-type-sick-form-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Buchen', exact: true }).tap()
    await expect(dialog).toHaveCount(0)
    expect(posted).toEqual([expect.objectContaining({ employeeId: OTHER_ID, leaveType: 'SICK', startOn: '2027-01-11' })])

    if (width < 1024) await showBookedWeek(page, state)
    await bookedCell(page, state).scrollIntoViewIfNeeded()
    await expectLabelFits(page, state, 'Krank')
    await expect(bookedCell(page, state)).toHaveAccessibleName(/Krankenstand/)
    await expect(page.getByText('Krankenstand gebucht: Florian Brandl')).toBeVisible()
    // The confirmation toast would cover the calendar; wait until it is gone.
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    expect(errors).toEqual([])
    await testInfo.attach(`hr-leave-type-sick-calendar-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1433: WHEN a role without HR rights opens a sick booking THEN the calendar and detail only say Abwesend (375px)', async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  const errors = trackErrors(page)
  const { state } = await setup(page, 375, 'ABSENT')
  await openTeamLeave(page, state)

  await showBookedWeek(page, state)
  await bookedCell(page, state).scrollIntoViewIfNeeded()
  await expectLabelFits(page, state, 'Abw.')
  await expect(bookedCell(page, state)).toHaveAccessibleName(/Abwesend/)
  await expect(page.getByText('Krankenstand')).toHaveCount(0)
  await testInfo.attach('hr-leave-type-absent-calendar-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await bookedCell(page, state).tap()
  const detail = page.getByTestId('leave-booking-details')
  await expect(detail.getByTestId('leave-booking-type')).toHaveText('Abwesend')
  await expect(detail.getByText('Verrechnet (Tage)')).toHaveCount(0)
  await expect(detail.getByText('Notiz')).toHaveCount(0)
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-type-absent-detail-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
