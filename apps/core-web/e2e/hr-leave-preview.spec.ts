import { test, expect, type Page, type Route, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockPlannedOrders, mockLeaveApprovalDefaults } from './fixtures/hr-leave'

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
async function mockLeave(page: Page, preview: PreviewMock, averageWorkdayMinutes = 510) {
  await mockPlannedOrders(page)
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
        averageWorkdayMinutes,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
  )
  await mockLeaveApprovalDefaults(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/leave\/preview/, (route) => {
    preview.requests.push(new URL(route.request().url()).searchParams.toString())
    return preview.respond(route)
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true, averageWorkdayMinutes }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(schedule)))
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: holidays })))
}

async function openSheet(page: Page, width: number, startOn = '2026-12-21', endOn = '2026-12-31') {
  await page.setViewportSize({ width, height: 812 })
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  await page.getByRole('dialog').getByRole('textbox', { name: 'Beginn', exact: true }).fill(startOn)
  await page.getByRole('dialog').getByRole('textbox', { name: 'Ende', exact: true }).fill(endOn)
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
      await expect(dialog.getByTestId('leave-preview')).toHaveText('8 Arbeitstage · 72 h 00 min · Rest 2026: 26,5 → 18 Tage')
      await expect(dialog.getByRole('button', { name: 'Buchen', exact: true })).toBeEnabled()
      const params = new URLSearchParams(preview.requests.at(-1))
      expect(params.get('employeeId')).toBe(EMPLOYEE_ID)
      expect(params.get('startOn')).toBe('2026-12-21')
      expect(params.get('endOn')).toBe('2026-12-31')
      await attach(page, testInfo, `leave-preview-ok-de-${width}`)
      expect(errors, 'console and network errors').toEqual([])
    })
  }
  for (const width of [375, 1280]) {
    test(`AUT-2591: WHEN 1022 of 11550 min are booked at average 462 THEN the preview shows 25 → 22,8 Tage at ${width}px`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      const body = previewBody({ workdays: 2, minutesCharged: 1022, remainingBeforeMinutes: 11550, remainingAfterMinutes: 10528 })
      const preview = previewMock((route) => route.fulfill(json(body)))
      await mockLeave(page, preview, 462)
      await openSheet(page, width, '2026-12-15', '2026-12-16')

      await expect(page.getByRole('dialog').getByTestId('leave-preview')).toHaveText('2 Arbeitstage · 17 h 02 min · Rest 2026: 25 → 22,8 Tage')
      await attach(page, testInfo, `leave-preview-avg462-de-${width}`)
      expect(errors, 'console and network errors').toEqual([])
    })
  }

  test('AUT-2591: WHEN the employee has no work-time model (average 0) THEN the preview uses 480 per day at 375px', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const body = previewBody({ workdays: 2, minutesCharged: 960, remainingBeforeMinutes: 12000, remainingAfterMinutes: 11040 })
    const preview = previewMock((route) => route.fulfill(json(body)))
    await mockLeave(page, preview, 0)
    await openSheet(page, 375, '2026-12-15', '2026-12-16')

    await expect(page.getByRole('dialog').getByTestId('leave-preview')).toHaveText('2 Arbeitstage · 16 h 00 min · Rest 2026: 25 → 23 Tage')
    await attach(page, testInfo, 'leave-preview-no-model-de-375')
    expect(errors, 'console and network errors').toEqual([])
  })

  for (const width of [375, 1280]) {
    test(`AUT-4241: WHEN a booking exceeds the leave earned in the first six months THEN only a hint shows at ${width}px`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      const body = previewBody({})
      const preview = previewMock((route) => route.fulfill(json({ ...body, parts: [{ ...body.parts[0], accruedMinutes: 2040 }] })))
      await mockLeave(page, preview)
      await openSheet(page, width)

      const dialog = page.getByRole('dialog')
      const hint = dialog.getByTestId('leave-preview-accrued')
      await expect(hint).toContainText('Erst 4 Tage erworben – Buchung möglich')
      await expect(dialog.getByRole('button', { name: 'Buchen', exact: true })).toBeEnabled()
      await hint.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `leave-preview-accrued-hint-de-${width}`)
      expect(errors, 'console and network errors').toEqual([])
    })
  }
})
