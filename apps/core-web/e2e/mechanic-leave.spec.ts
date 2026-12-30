import { expect, test, type Page } from '@playwright/test'
import { mockBookablePreview } from './fixtures/hr-leave'
import { AutoCorePage } from './pom/AutoCorePage'
import deHr from '../../../locales/de/hr.json' with { type: 'json' }

/** AUT-1426: a mechanic sees the remaining leave and own bookings, books and cancels leave. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const YEAR = new Date().getUTCFullYear()
const FUTURE = `${YEAR + 1}-03-02`

type Booking = { id: string; employeeId: string; startOn: string; endOn: string; status: string; minutesCharged: number; note: string | null; leaveType?: string }

async function mockApis(
  page: Page,
  bookings: Booking[],
  options: { leaveStatus?: number; averageWorkdayMinutes?: number; deductFromRemaining?: boolean } = {},
) {
  const requests: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: EMPLOYEE_ID, name: 'Lukas Hofer', role: 'MECHANIC', annualLeaveMinutes: 12000 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12000,
        averageWorkdayMinutes: options.averageWorkdayMinutes ?? 510,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), async (route) => {
    const request = route.request()
    requests.push(`${request.method()} ${new URL(request.url()).pathname}`)
    if (options.leaveStatus && options.leaveStatus >= 400) return route.fulfill(json({ message: 'boom' }, options.leaveStatus))
    if (request.method() === 'POST') {
      const payload = request.postDataJSON() as { startOn: string; endOn: string }
      bookings.push({ id: 'new-1', employeeId: EMPLOYEE_ID, ...payload, status: 'BOOKED', minutesCharged: 480, note: null })
      return route.fulfill(json(bookings.at(-1), 201))
    }
    // Like the backend: only the bookings that start in the requested year.
    const year = Number(new URL(request.url()).searchParams.get('year') ?? YEAR)
    const inYear = bookings.filter((booking) => Number(booking.startOn.slice(0, 4)) === year)
    const charged = options.deductFromRemaining
      ? inYear.filter((b) => b.status === 'BOOKED' || b.status === 'REQUESTED').reduce((sum, b) => sum + b.minutesCharged, 0)
      : 0
    return route.fulfill(json({ year, allowanceMinutes: 12000, carryoverMinutes: 0, remainingMinutes: 12000 - charged, bookings: inYear }))
  })
  await page.route(/\/api\/hr\/leave\/[^/]+\/cancel$/, async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)
    requests.push(`${route.request().method()} cancel ${id}`)
    const cancelled = bookings.find((booking) => booking.id === id)
    if (cancelled) cancelled.status = 'CANCELLED'
    return route.fulfill(json(cancelled))
  })
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  return requests
}

function watchErrors(page: Page) {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`)
  })
  return problems
}

async function expectTouchTargets(page: Page) {
  const small = await page.locator('main').evaluate((main) =>
    Array.from(main.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]), textarea, select'))
      .filter((element) => element.getClientRects().length > 0)
      .filter((element) => element.getBoundingClientRect().height < 43.5)
      .map((element) => element.getAttribute('aria-label') ?? element.textContent?.trim() ?? element.tagName),
  )
  expect(small).toEqual([])
}

for (const viewport of [
  { width: 768, height: 1024 },
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Mechanic leave ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport })

    test('queue links to My leave, shows balance and bookings, books and cancels', async ({ page }, testInfo) => {
      const problems = watchErrors(page)
      const bookings: Booking[] = [
        { id: 'b-1', employeeId: EMPLOYEE_ID, startOn: FUTURE, endOn: FUTURE, status: 'BOOKED', minutesCharged: 480, note: 'Sommer' },
      ]
      const requests = await mockApis(page, bookings)
      await new AutoCorePage(page, '').navigate('/mechanic/queue')
      await page.getByTestId('mechanic-leave-link').click()

      await expect(page.getByRole('heading', { name: deHr.leave.mechanic.title })).toBeVisible()
      await expect(page.getByTestId(`mechanic-leave-balance-${YEAR}`)).toContainText(/Rest \d{4}: ≈ 23,5 Tage/)
      await expect(page.getByTestId(`mechanic-leave-balance-${YEAR + 1}`)).toContainText(/Rest \d{4}: ≈ 23,5 Tage/)
      await expect(page.getByTestId('mechanic-leave-booking')).toHaveCount(1)
      await expectTouchTargets(page)
      await testInfo.attach(`mechanic-leave-overview-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: deHr.leave.mechanic.book }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText(deHr.leave.bookingSheet.bookOwnTitle)).toBeVisible()
      await expect(dialog.getByText(deHr.leave.bookingSheet.bookOwnDescription)).toBeVisible()
      await expect(dialog.getByText(deHr.leave.bookingSheet.bookDescription)).toHaveCount(0)
      await expect(dialog.getByText(deHr.leave.bookingSheet.employee, { exact: true })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: deHr.leave.bookingSheet.submitBook })).toHaveCount(0)
      await expect(page.getByRole('textbox', { name: deHr.leave.bookingSheet.start, exact: true })).toBeFocused()
      await testInfo.attach(`mechanic-leave-dialog-own-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('textbox', { name: deHr.leave.bookingSheet.start, exact: true }).fill(`${YEAR + 1}-04-06`)
      await page.getByRole('textbox', { name: deHr.leave.bookingSheet.end, exact: true }).fill(`${YEAR + 1}-04-06`)
      await page.getByRole('button', { name: deHr.leave.bookingSheet.submitOwn, exact: true }).click()
      await expect(page.getByTestId('mechanic-leave-booking')).toHaveCount(2)
      expect(requests).toContain('POST /api/hr/me/leave')
      await testInfo.attach(`mechanic-leave-booked-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: deHr.leave.cancel }).first().click()
      await page.getByRole('alertdialog').getByRole('button', { name: deHr.leave.cancel }).click()
      await expect(page.getByText(deHr.leave.mechanic.cancelled).first()).toBeVisible()
      expect(requests).toContain('POST cancel new-1')
      expect(requests.filter((entry) => entry.startsWith('POST cancel'))).toHaveLength(1)
      await expect(page.getByRole('button', { name: deHr.leave.cancel })).toHaveCount(1)
      await testInfo.attach(`mechanic-leave-cancelled-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  })
}

/** AUT-4223: office-entered sick leave is named on the card and cannot be cancelled by the mechanic. */
test('AUT-4223 names Krankenstand and offers cancel for vacation only', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const problems = watchErrors(page)
  const booking = { employeeId: EMPLOYEE_ID, status: 'BOOKED', minutesCharged: 480, note: null }
  await mockApis(page, [
    { ...booking, id: 'vacation', startOn: FUTURE, endOn: FUTURE, leaveType: 'VACATION' },
    { ...booking, id: 'sick', startOn: `${YEAR + 1}-04-05`, endOn: `${YEAR + 1}-04-06`, leaveType: 'SICK' },
  ])
  await new AutoCorePage(page, '').navigate('/mechanic/leave')

  const cards = page.getByTestId('mechanic-leave-booking')
  await expect(cards.filter({ hasText: deHr.leave.types.SICK })).toHaveCount(1)
  await expect(cards.filter({ hasText: deHr.leave.types.SICK }).getByRole('button')).toHaveCount(0)
  await expect(cards.filter({ hasText: deHr.leave.types.VACATION }).getByRole('button', { name: deHr.leave.cancel })).toBeVisible()
  await testInfo.attach('mechanic-leave-sick-no-cancel-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(problems).toEqual([])
})

/** AUT-4225: the preview tells the mechanic that holidays are missing; no settings link. */
test('AUT-4225 reports missing holidays to the mechanic at 375px', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const problems = watchErrors(page)
  const failed: string[] = []
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`)
  })
  await mockApis(page, [])
  await page.route(/\/api\/hr\/leave\/planned-orders/, (route) => route.fulfill(json({ orders: [] })))
  await mockBookablePreview(page, { missingHolidayYear: YEAR + 1 })
  await new AutoCorePage(page, '').navigate('/mechanic/leave')
  await page.getByRole('button', { name: deHr.leave.mechanic.book }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: deHr.leave.bookingSheet.start, exact: true }).fill(`${YEAR + 1}-12-25`)
  await dialog.getByRole('textbox', { name: deHr.leave.bookingSheet.end, exact: true }).fill(`${YEAR + 1}-12-27`)

  const hint = dialog.getByTestId('leave-holidays-missing')
  await expect(hint).toHaveText(`Feiertage ${YEAR + 1} fehlen noch, bitte im Büro melden.`)
  await expect(hint.getByRole('link')).toHaveCount(0)
  await hint.scrollIntoViewIfNeeded()
  await testInfo.attach('mechanic-leave-holidays-missing-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  // With holidays on file the preview reports no gap.
  await mockBookablePreview(page)
  await dialog.getByRole('textbox', { name: deHr.leave.bookingSheet.end, exact: true }).fill(`${YEAR + 1}-12-28`)
  await expect(dialog.getByTestId('leave-preview')).toBeVisible()
  await expect(hint).toHaveCount(0)
  expect(failed).toEqual([])
  expect(problems).toEqual([])
})

/** AUT-2391: without any work schedule `/hr/me` answers 0; the page shows minutes, not estimated days. */
for (const viewport of [
  { width: 768, height: 1024 },
  { width: 375, height: 812 },
]) {
  test(`AUT-2391 shows remaining leave in minutes without a work schedule ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const problems = watchErrors(page)
    await mockApis(page, [], { averageWorkdayMinutes: 0 })
    await new AutoCorePage(page, '').navigate('/mechanic/leave')

    await expect(page.getByTestId(`mechanic-leave-balance-${YEAR}`)).toContainText(/Rest \d{4}: 12000 Min/)
    await expect(page.getByTestId(`mechanic-leave-balance-${YEAR}`)).not.toContainText('Tage')
    await testInfo.attach(`mechanic-leave-no-schedule-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}

/** AUT-2267: the shared Textarea in the booking note stays usable; long text scrolls inside the field. */
for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Mechanic leave note textarea ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport })

    test('accepts input and long text scrolls inside the field', async ({ page }, testInfo) => {
      await mockApis(page, [])
      await new AutoCorePage(page, '').navigate('/mechanic/leave')
      await page.getByRole('button', { name: deHr.leave.mechanic.book }).click()

      const note = page.getByPlaceholder(deHr.leave.bookingSheet.notePlaceholder)
      await expect(note).toBeVisible()
      await note.fill('Kurze Notiz')
      await expect(note).toHaveValue('Kurze Notiz')
      expect((await note.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)

      const long = Array.from({ length: 40 }, (_, i) => `Zeile ${i + 1}`).join('\n')
      await note.fill(long)
      await expect(note).toHaveValue(long)
      const metrics = await note.evaluate((el) => ({ client: el.clientHeight, scroll: el.scrollHeight }))
      expect(metrics.scroll).toBeGreaterThan(metrics.client)
      await note.evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      expect(await note.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      await testInfo.attach(`shared-textarea-long-text-scrolls-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

/** AUT-3084: a mechanic can cancel an open (REQUESTED) leave request in 2 taps and the balance updates immediately. */
for (const viewport of [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
]) {
  test.describe(`AUT-3084 Mechanic leave cancel requested ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport })

    test('shows cancel button on REQUESTED card, cancels in 2 taps, and restores balance', async ({ page }, testInfo) => {
      const problems = watchErrors(page)
      const bookings: Booking[] = [
        { id: 'req-1', employeeId: EMPLOYEE_ID, startOn: FUTURE, endOn: FUTURE, status: 'REQUESTED', minutesCharged: 510, note: 'Arzttermin' },
      ]
      const requests = await mockApis(page, bookings, { deductFromRemaining: true })
      await new AutoCorePage(page, '').navigate('/mechanic/leave')

      const card = page.getByTestId('mechanic-leave-booking').first()
      await expect(card).toBeVisible()
      await expect(card).toContainText('Angefragt')
      await expect(page.getByTestId(`mechanic-leave-balance-${YEAR + 1}`)).toContainText(`Rest ${YEAR + 1}: ≈ 22,5 Tage`)
      await expect(card.getByRole('button', { name: deHr.leave.cancel })).toBeVisible()
      await expectTouchTargets(page)
      await testInfo.attach(`mechanic-leave-requested-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await card.getByRole('button', { name: deHr.leave.cancel }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: deHr.leave.cancel }).click()

      await expect(page.getByText(deHr.leave.mechanic.cancelled).first()).toBeVisible()
      expect(requests).toContain('POST cancel req-1')
      await expect(card.getByRole('button', { name: deHr.leave.cancel })).toHaveCount(0)
      await expect(page.getByTestId(`mechanic-leave-balance-${YEAR + 1}`)).toContainText(`Rest ${YEAR + 1}: ≈ 23,5 Tage`)
      await testInfo.attach(`mechanic-leave-requested-cancelled-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  })
}
