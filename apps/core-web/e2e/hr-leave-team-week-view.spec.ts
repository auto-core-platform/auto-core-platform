import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1431: below lg the team calendar shows one week (7 columns) that opens on the current week,
 * without sideways scrolling and with touch targets of at least 44px.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'

function trackErrors(page: Page): string[] {
  const errors: string[] = []
  const isFlowUrl = (url: string) => /\/api\/(hr|employees)/.test(url)
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const isResourceNoise = message.text().startsWith('Failed to load resource') && !isFlowUrl(message.location().url)
    if (!isResourceNoise) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function mockHr(page: Page, options: { bookings: boolean; leaveStatus?: number }) {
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
    if (options.leaveStatus && options.leaveStatus !== 200) {
      return route.fulfill({
        status: options.leaveStatus,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: options.leaveStatus, code: 'HTTP_500', message: 'Fehler' }),
      })
    }
    // Booked for the whole requested month (through its real last day), so the visible week always shows an absence.
    const from = new URL(route.request().url()).searchParams.get('from') ?? ''
    const month = from.slice(0, 7)
    const [year, monthNumber] = month.split('-').map(Number)
    const lastDay = String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, '0')
    return route.fulfill(
      json(
        options.bookings
          ? [
              {
                id: '33333333-3333-4333-8333-333333333333',
                employeeId: OTHER_ID,
                startOn: `${month}-01`,
                endOn: `${month}-${lastDay}`,
                status: 'BOOKED',
                minutesCharged: 1030,
                note: null,
                employee: { id: OTHER_ID, name: 'Florian Brandl' },
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
            ]
          : [],
      ),
    )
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

for (const [label, width, height] of [['tablet', 768, 1024], ['phone', 390, 844]] as const) {
  test(`AUT-1431: WHEN the team calendar opens on a ${label} THEN one week shows without sideways scrolling and with 44px targets`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    await mockHr(page, { bookings: true })
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    const week = page.getByTestId('team-leave-week-view')
    await week.scrollIntoViewIfNeeded()
    await expect(week).toBeVisible()
    await expect(page.getByTestId('team-leave-month-grid')).toHaveCount(0)
    await expect(week.getByText('Gebucht').first()).toBeVisible()

    const overflow = await week.evaluate((element) => element.scrollWidth - element.clientWidth)
    expect(overflow).toBe(0)
    const cell = week.locator('[data-testid^="leave-cell-"]').first()
    const box = (await cell.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(errors).toEqual([])
    await testInfo.attach(`hr-leave-team-week-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1431: WHEN the week is paged THEN the range changes and the first week disables previous', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockHr(page, { bookings: false })
  await new AutoCorePage(page, '').navigate('/hr/leave')

  const range = page.getByTestId('team-leave-week-range')
  await range.scrollIntoViewIfNeeded()
  const previous = page.getByRole('button', { name: 'Vorherige Woche' })
  while (await previous.isEnabled()) await previous.click()
  await expect(range).toContainText('Woche 1.–')
  await page.getByRole('button', { name: 'Nächste Woche' }).click()
  await expect(range).not.toContainText('Woche 1.–')
  await expect(page.getByTestId('team-leave-week-view').getByText('Gebucht')).toHaveCount(0)
  await testInfo.attach('hr-leave-team-week-empty-de-390', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1431: WHEN the leave request fails THEN no booked cell shows in the week view', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockHr(page, { bookings: false, leaveStatus: 500 })
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await expect(page.getByTestId('team-leave-week-range')).toBeVisible()
  await expect(page.getByTestId('team-leave-week-view').getByText('Gebucht')).toHaveCount(0)
  await testInfo.attach('hr-leave-team-week-error-de-390', { body: await page.screenshot(), contentType: 'image/png' })
})
