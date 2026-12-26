import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { json, leaveBooking, mockBookablePreview, mockPlannedOrders, mockHrLeave, OTHER_ID, trackErrors, type HrLeaveMockState } from './fixtures/hr-leave'

/** AUT-1429: after booking leave a toast confirms employee, range and days, with Anzeigen (jump to month) and Rückgängig (cancel). */
const TOAST = 'Urlaub gebucht: Florian Brandl, 11.01.2027–15.01.2027 (5 Tage)'

/** POST /api/hr/leave answers with a booked record of the other employee (average workday 480 min); cancels use the `mockHrLeave` route. */
async function mockLeavePost(page: Page, booked: { startOn: string; endOn: string; minutesCharged: number }) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ ...json({ ...leaveBooking('team', booked.startOn), ...booked }), status: 201 })
      : route.fallback(),
  )
}

async function setup(page: Page, width: number): Promise<HrLeaveMockState> {
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'team')
  await mockLeavePost(page, { startOn: '2027-01-11', endOn: '2027-01-15', minutesCharged: 2400 })
  await mockPlannedOrders(page)
  await mockBookablePreview(page)
  await page.setViewportSize({ width, height: 812 })
  return state
}

async function bookForOther(page: Page) {
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Mitarbeiter').selectOption(OTHER_ID)
  await dialog.getByRole('textbox', { name: 'Beginn', exact: true }).fill('2027-01-11')
  await dialog.getByRole('textbox', { name: 'Ende', exact: true }).fill('2027-01-15')
  await dialog.getByRole('button', { name: 'Buchen', exact: true }).click()
}

/** Screenshot once sonner has finished its entry animation (visible alone is true at opacity 0). */
async function attachSettled(page: Page, testInfo: TestInfo, name: string, toastText: string) {
  const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: toastText })
  await expect(toast).toBeVisible()
  await expect.poll(() => toast.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

test.describe('Urlaub buchen: Bestätigung (AUT-1429)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN leave is booked THEN a toast names employee, range and days, Anzeigen jumps to the month (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await setup(page, width)
      await bookForOther(page)

      await expect(page.getByRole('dialog')).toHaveCount(0)
      await attachSettled(page, testInfo, `leave-booked-toast-de-${width}`, TOAST)

      await page.locator('[data-sonner-toast]').filter({ hasText: TOAST }).getByRole('button', { name: 'Anzeigen' }).click()
      const heading = page.getByText('Jänner 2027', { exact: true })
      await heading.scrollIntoViewIfNeeded()
      await expect(heading).toBeVisible()
      await testInfo.attach(`leave-booked-toast-show-month-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('WHEN Rückgängig is clicked THEN the booking is cancelled and the toast confirms (375px)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const state = await setup(page, 375)
    await bookForOther(page)

    await page.locator('[data-sonner-toast]').filter({ hasText: TOAST }).getByRole('button', { name: 'Rückgängig' }).click()
    await expect.poll(() => state.cancelled).toBe(true)
    await attachSettled(page, testInfo, 'leave-booked-toast-undone-de-375', 'Buchung storniert')
    expect(errors).toEqual([])
  })
})
