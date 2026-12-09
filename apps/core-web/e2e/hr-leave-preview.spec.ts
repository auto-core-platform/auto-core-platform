import { test, expect, type Page, type Route, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmptyPlanner } from './fixtures/hr-leave'

/**
 * AUT-1421: WHEN start and end are valid THEN the "Urlaub buchen" dialog shows the workdays and the remaining
 * leave before and after; WHEN the remaining leave is too small THEN it warns and blocks booking; the flow logs
 * no console or network errors.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'

type PreviewMock = { requests: string[]; respond: (route: Route) => Promise<void> }

type PreviewPart = { year: number; workdays: number; minutesCharged: number; remainingBeforeMinutes: number; remainingAfterMinutes: number; bookable: boolean }

const previewBody = (part: Partial<PreviewPart> = {}, total: Record<string, unknown> = {}) => {
  const first: PreviewPart = { year: 2026, workdays: 8, minutesCharged: 4320, remainingBeforeMinutes: 13500, remainingAfterMinutes: 9180, bookable: true, ...part }
  return { workdays: first.workdays, minutesCharged: first.minutesCharged, bookable: first.bookable, parts: [first], ...total }
}

function previewMock(respond: (route: Route) => Promise<void>): PreviewMock {
  return { requests: [], respond }
}

const workday = (weekday: number, isWorking: boolean) => ({
  weekday,
  isWorking,
  startTime: isWorking ? '08:00' : null,
  endTime: isWorking ? '17:30' : null,
  breakMinutes: isWorking ? 60 : 0,
})
const schedule = {
  current: {
    id: 'sched-1',
    effectiveFrom: '2026-01-01',
    siteId: null,
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => workday(weekday, weekday <= 5)),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  history: [],
}
async function mockLeave(page: Page, preview: PreviewMock) {
  await mockEmptyPlanner(page)
  const holidays = [{ id: 'h-1', name: 'Neujahr', observedOn: '2026-01-01', repeatsAnnually: true, isClosed: true, openTime: null, closeTime: null, source: 'IMPORTED' }]
  const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12875,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/leave\/preview/, (route) => {
    preview.requests.push(new URL(route.request().url()).searchParams.toString())
    return preview.respond(route)
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: holidays })))
}


async function openSheet(page: Page, width: number, startOn = '2026-12-21', endOn = '2026-12-31') {
  await page.setViewportSize({ width, height: 812 })
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  await page.getByRole('dialog').getByLabel('Beginn').fill(startOn)
  await page.getByRole('dialog').getByLabel('Ende').fill(endOn)
}

/** Console errors, page errors and failed (>= 400) responses of the flow. */
function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Urlaub buchen: Vorschau (AUT-1421)', () => {
  for (const width of [375, 1280]) {
    test(`WHEN the range is valid THEN workdays and remaining days before and after show at ${width}px`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      const preview = previewMock((route) => route.fulfill(json(previewBody({}))))
      await mockLeave(page, preview)
      await openSheet(page, width)

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('leave-preview')).toHaveText('8 Arbeitstage · Rest 2026: 25 → 17 Tage')
      await expect(dialog.getByRole('button', { name: '+ Urlaub' })).toBeEnabled()
      const params = new URLSearchParams(preview.requests.at(-1))
      expect(params.get('employeeId')).toBe(EMPLOYEE_ID)
      expect(params.get('startOn')).toBe('2026-12-21')
      expect(params.get('endOn')).toBe('2026-12-31')
      await attach(page, testInfo, `leave-preview-ok-de-${width}`)
      expect(errors, 'console and network errors').toEqual([])
    })
  }

  for (const width of [375, 1280]) {
    test(`WHEN the remaining leave is too small THEN it warns and blocks booking at ${width}px`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      const preview = previewMock((route) =>
        route.fulfill(json(previewBody({ workdays: 2, minutesCharged: 1080, remainingBeforeMinutes: 0, remainingAfterMinutes: -1080, bookable: false }))),
      )
      await mockLeave(page, preview)
      await openSheet(page, width, '2026-12-14', '2026-12-15')

      const dialog = page.getByRole('dialog')
      const warning = dialog.getByTestId('leave-preview')
      await expect(warning).toContainText('2 Arbeitstage · Rest 2026: 0 → -2 Tage')
      await expect(warning).toContainText('Nicht genug Resturlaub')
      await expect(dialog.getByRole('button', { name: '+ Urlaub' })).toBeDisabled()
      await attach(page, testInfo, `leave-preview-insufficient-de-${width}`)
      expect(errors, 'console and network errors').toEqual([])
    })
  }

  test('WHEN the range spans New Year THEN the rest is shown per year at 375px', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const preview = previewMock((route) =>
      route.fulfill(
        json({
          workdays: 8,
          minutesCharged: 4320,
          bookable: true,
          parts: [
            { year: 2026, workdays: 2, minutesCharged: 1080, remainingBeforeMinutes: 13500, remainingAfterMinutes: 12420, bookable: true },
            { year: 2027, workdays: 6, minutesCharged: 3240, remainingBeforeMinutes: 13500, remainingAfterMinutes: 10260, bookable: true },
          ],
        }),
      ),
    )
    await mockLeave(page, preview)
    await openSheet(page, 375, '2026-12-28', '2027-01-08')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('leave-preview')).toHaveText('8 Arbeitstage · Rest 2026: 25 → 23 Tage · Rest 2027: 25 → 19 Tage')
    await expect(dialog.getByRole('button', { name: '+ Urlaub' })).toBeEnabled()
    const params = new URLSearchParams(preview.requests.at(-1))
    expect(params.get('startOn')).toBe('2026-12-28')
    expect(params.get('endOn')).toBe('2027-01-08')
    await attach(page, testInfo, 'leave-preview-new-year-de-375')
    expect(errors, 'console and network errors').toEqual([])
  })

  test('WHEN the range has no workday THEN it says so and blocks booking at 375px', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const preview = previewMock((route) =>
      route.fulfill(json(previewBody({}, { workdays: 0, minutesCharged: 0, bookable: false, parts: [] }))),
    )
    await mockLeave(page, preview)
    await openSheet(page, 375, '2026-12-12', '2026-12-13')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('leave-preview')).toHaveText('Keine Arbeitstage im Zeitraum')
    await expect(dialog.getByRole('button', { name: '+ Urlaub' })).toBeDisabled()
    await attach(page, testInfo, 'leave-preview-no-workdays-de-375')
    expect(errors, 'console and network errors').toEqual([])
  })

  test('WHEN end is before start THEN no preview is requested at 375px', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const preview = previewMock((route) => route.fulfill(json(previewBody({}))))
    await mockLeave(page, preview)
    await openSheet(page, 375, '2026-12-10', '2026-12-08')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Ende')).toHaveValue('2026-12-08')
    await expect(dialog.getByTestId('leave-preview')).toHaveCount(0)
    // Only the transient single-day range after the start was typed may be requested, never the reversed one.
    expect(preview.requests.filter((query) => query.includes('endOn=2026-12-08'))).toEqual([])
    await expect(dialog.getByRole('button', { name: '+ Urlaub' })).toBeDisabled()
    await attach(page, testInfo, 'leave-preview-invalid-range-de-375')
    expect(errors, 'console and network errors').toEqual([])
  })

  test('WHEN the preview fails THEN a short note shows and booking stays possible at 375px', async ({ page }, testInfo) => {
    const preview = previewMock((route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ statusCode: 500, message: 'boom' }) }))
    await mockLeave(page, preview)
    await openSheet(page, 375)

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('leave-preview-error')).toHaveText('Vorschau nicht verfügbar')
    await expect(dialog.getByRole('button', { name: '+ Urlaub' })).toBeEnabled()
    await attach(page, testInfo, 'leave-preview-unavailable-de-375')
  })
})
