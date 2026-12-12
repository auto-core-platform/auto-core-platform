import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockBookablePreview, mockEmptyPlanner } from './fixtures/hr-leave'

/** AUT-1429: after booking leave a toast confirms employee, range and days, with Anzeigen (jump to month) and Rückgängig (cancel). */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const LUKAS_ID = '22222222-2222-4222-8222-222222222222'
const booked = {
  id: 'leave-1',
  employeeId: LUKAS_ID,
  startOn: '2027-01-11',
  endOn: '2027-01-15',
  status: 'BOOKED',
  minutesCharged: 2400,
  note: null,
  createdAt: '2026-12-12T00:00:00.000Z',
  updatedAt: '2026-12-12T00:00:00.000Z',
}
const TOAST = 'Urlaub gebucht: Lukas Hofer, 11.01.2027–15.01.2027 (5 Tage)'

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

async function mockLeave(page: Page, onCancel: () => void) {
  const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: ME_ID, name: 'Max Mechaniker', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12875,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) =>
    route.request().method() === 'POST' ? route.fulfill(json(booked)) : route.fulfill(json([])),
  )
  await page.route(/\/api\/hr\/leave\/leave-1\/cancel$/, (route) => {
    onCancel()
    return route.fulfill(json({ ...booked, status: 'CANCELLED' }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(
      json({
        data: [
          { id: ME_ID, name: 'Max Mechaniker', role: 'MECHANIC', isActive: true },
          { id: LUKAS_ID, name: 'Lukas Hofer', role: 'MECHANIC', isActive: true, averageWorkdayMinutes: 480 },
        ],
        meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
      }),
    ),
  )
  await page.route(new RegExp(`/api/hr/employees/(${ME_ID}|${LUKAS_ID})/work-schedule`), (route) => route.fulfill(json(schedule)))
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) =>
    route.fulfill(json({ data: [{ id: 'h-1', name: 'Christtag', observedOn: '2026-12-25', repeatsAnnually: false, isClosed: true, openTime: null, closeTime: null, source: 'IMPORTED' }] })),
  )
  await mockEmptyPlanner(page, [])
  await mockBookablePreview(page)
}

async function bookForLukas(page: Page, width: number) {
  await page.setViewportSize({ width, height: 812 })
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Urlaub' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Mitarbeiter').selectOption(LUKAS_ID)
  await dialog.getByLabel('Beginn').fill('2027-01-11')
  await dialog.getByLabel('Ende').fill('2027-01-15')
  await dialog.getByRole('button', { name: '+ Urlaub' }).click()
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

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

test.describe('Urlaub buchen: Bestätigung (AUT-1429)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN leave is booked THEN a toast names employee, range and days, Anzeigen jumps to the month (${width}px)`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      await mockLeave(page, () => undefined)
      await bookForLukas(page, width)

      const toast = page.locator('[data-sonner-toast]').filter({ hasText: TOAST })
      await expect(toast).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await attach(page, testInfo, `leave-booked-toast-de-${width}`)

      await toast.getByRole('button', { name: 'Anzeigen' }).click()
      await expect(page.getByText('Jänner 2027', { exact: true })).toBeVisible()
      await attach(page, testInfo, `leave-booked-toast-show-month-de-${width}`)
      expect(errors).toEqual([])
    })
  }

  test('WHEN Rückgängig is clicked THEN the booking is cancelled and the toast confirms (375px)', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    let cancelled = 0
    await mockLeave(page, () => {
      cancelled += 1
    })
    await bookForLukas(page, 375)

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: TOAST })
    await toast.getByRole('button', { name: 'Rückgängig' }).click()
    await expect.poll(() => cancelled).toBe(1)
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Buchung storniert' })).toBeVisible()
    await attach(page, testInfo, 'leave-booked-toast-undone-de-375')
    expect(errors).toEqual([])
  })
})
