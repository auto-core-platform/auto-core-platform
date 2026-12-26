import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { formatLocalDateInZone, zonedWallClockToUtc } from '../src/lib/format/timezone'

/**
 * AUT-1383: /hr/clock has a month view with one row per employee (work, break, doctor, incomplete days), a one-click
 * "Vormonat" and a CSV export with every day. Dates derive from the real clock in the tenant time zone.
 */
const ZONE = 'Europe/Vienna'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const today = formatLocalDateInZone(new Date(), ZONE)
const [Y, M] = today.split('-').map(Number)
const prev = new Date(Date.UTC(Y, M - 2, 1))
const prevMonth = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`
const prevYear = prev.getUTCFullYear()
const prevMonthNo = prev.getUTCMonth() + 1
const at = (day: number, time: string) => {
  const [hour, minute] = time.split(':').map(Number)
  return zonedWallClockToUtc(ZONE, prevYear, prevMonthNo, day, hour, minute).toISOString()
}

const ANNA = { id: '11111111-1111-4111-8111-111111111111', name: 'Anna Leiter' }
const BERND = { id: '22222222-2222-4222-8222-222222222222', name: 'Bernd Mechaniker' }

const event = (id: string, employeeId: string, type: string, day: number, time: string, extra = {}) => ({
  id, employeeId, type, source: 'SELF', occurredAt: at(day, time), note: null, createdAt: at(day, time),
  correctsEventId: null, voided: false, voidReason: null, voidedAt: null, needsReview: false, ...extra,
})

const EVENTS = [
  event('a1', ANNA.id, 'CLOCK_IN', 3, '07:20'), event('a2', ANNA.id, 'PAUSE', 3, '12:00'),
  event('a3', ANNA.id, 'CLOCK_IN', 3, '12:30'), event('a4', ANNA.id, 'CLOCK_OUT', 3, '17:00'),
  event('a5', ANNA.id, 'CLOCK_IN', 4, '08:00'), event('a6', ANNA.id, 'CLOCK_OUT', 4, '16:00'),
  event('b1', BERND.id, 'CLOCK_IN', 3, '08:00'),
  event('b2', BERND.id, 'CLOCK_OUT', 3, '16:00', { source: 'AUTO_SHIFT_CLOSE', needsReview: true }),
]

const shift = (day: number, from: string, to: string, workMinutes: number, pauseMinutes = 0) => ({
  startAt: at(day, from), endAt: at(day, to), workMinutes, pauseMinutes, doctorMinutes: 0, running: false,
})
const total = (employeeId: string, day: number, workMinutes: number, pauseMinutes = 0, shifts: ReturnType<typeof shift>[] = [], nightMinutes = 0) => ({
  employeeId, day: `${prevMonth}-${String(day).padStart(2, '0')}`, workMinutes, pauseMinutes, doctorMinutes: 0, nightMinutes, breakMissing: false, incomplete: false, shifts,
})
const TOTALS = [
  total(ANNA.id, 3, 550, 30, [shift(3, '07:20', '17:00', 550, 30)]),
  total(ANNA.id, 4, 480, 0, [shift(4, '08:00', '16:00', 480)]),
  total(BERND.id, 3, 480, 0, [shift(3, '08:00', '16:00', 480)]),
]
const calendarDay = (employeeId: string, day: number, extra = {}) => ({
  employeeId, day: `${prevMonth}-${String(day).padStart(2, '0')}`, absences: [], holidayName: null, expectedWork: true, ...extra,
})
// Day 4: work on a holiday; day 5: vacation.
const CALENDAR = [
  calendarDay(ANNA.id, 4, { holidayName: 'Testfeiertag', expectedWork: false }),
  calendarDay(ANNA.id, 5, { absences: [{ type: 'VACATION', minutes: 480 }] }),
]

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    const isResourceNoise = message.text().includes('Failed to load resource')
    if (message.type() === 'error' && !isResourceNoise) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  return errors
}

type MonthData = { events: unknown[]; totals: unknown[] }

async function readDownload(page: Page, testId: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId(testId).click()])
  const chunks: Buffer[] = []
  for await (const chunk of await download.createReadStream()) chunks.push(Buffer.from(chunk))
  return { name: download.suggestedFilename(), csv: Buffer.concat(chunks).toString('utf8') }
}

async function mockHr(page: Page, { events = EVENTS, totals = TOTALS, fail = false, ranges = [] as string[], byMonth = undefined as Record<string, MonthData> | undefined, calendar = CALENDAR as unknown[], daySummary = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false } } = {}) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { ...ANNA, role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: ZONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [], summary: { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false } })),
  )
  await page.route(/\/api\/hr\/attendance\/[0-9a-f-]+\/clock/, (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [], summary: { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [ANNA, BERND].map((member) => ({ ...member, role: 'MECHANIC', isActive: true })), meta: { total: 2, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/hr\/leave(\?.*)?$/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/summary/, (route) => route.fulfill(json(daySummary)))
  await page.route(/\/api\/hr\/attendance\/calendar/, (route) => {
    const from = new URL(route.request().url()).searchParams.get('from') ?? ''
    return route.fulfill(json(from.startsWith(prevMonth) && !byMonth ? calendar : []))
  })
  await page.route(/\/api\/hr\/attendance\/day-totals/, (route) => {
    const from = new URL(route.request().url()).searchParams.get('from') ?? ''
    if (fail) return route.fulfill(json({ statusCode: 500, message: 'Auswertung kaputt' }, 500))
    if (byMonth) return route.fulfill(json(byMonth[from.slice(0, 7)]?.totals ?? []))
    return route.fulfill(json(from.startsWith(prevMonth) ? totals : []))
  })
  await page.route(/\/api\/hr\/attendance(\?.*)?$/, (route) => {
    const url = new URL(route.request().url())
    ranges.push(`${url.searchParams.get('from')}..${url.searchParams.get('to')}`)
    const from = url.searchParams.get('from') ?? ''
    if (fail) return route.fulfill(json({ statusCode: 500, message: 'Auswertung kaputt' }, 500))
    if (byMonth) return route.fulfill(json(byMonth[from.slice(0, 7)]?.events ?? []))
    return route.fulfill(json(from.startsWith(prevMonth) ? events : []))
  })
}

for (const width of [1280, 375]) {
  test.describe(`Zeiterfassung month view at ${width}px (AUT-1383)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 800 : 900 } })

    test('WHEN Vormonat is clicked THEN totals per employee and incomplete days show', async ({ page }, testInfo) => {
      const ranges: string[] = []
      const errors = collectErrors(page)
      await mockHr(page, { ranges })
      await new AutoCorePage(page, '').navigate('/hr/clock')
      await page.getByRole('button', { name: 'Monat', exact: true }).click()
      await page.getByRole('button', { name: 'Vormonat', exact: true }).click()

      await expect(page.getByRole('heading', { name: 'Monatsauswertung' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Monatsauswertung' }).getByText('Anna Leiter').first()).toBeVisible()
      await expect(page.getByRole('region', { name: 'Monatsauswertung' }).getByText('17:10').first()).toBeVisible()
      await expect(page.getByTestId('month-incomplete')).toHaveCount(1)
      expect(ranges.some((range) => range.startsWith(`${prevMonth}-01..${prevMonth}-`))).toBe(true)
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`hr-clock-month-previous-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN the month has no events THEN employees show with 0:00 totals', async ({ page }, testInfo) => {
      await mockHr(page, { events: [] })
      await new AutoCorePage(page, '').navigate('/hr/clock?view=month')
      await expect(page.getByRole('heading', { name: 'Monatsauswertung' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Monatsauswertung' }).getByText('Bernd Mechaniker').first()).toBeVisible()
      await expect(page.getByTestId('month-incomplete')).toHaveCount(0)
      await expect(page.getByTestId('month-attendance-export')).toBeDisabled()
      await testInfo.attach(`hr-clock-month-empty-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN loading the month fails THEN an error alert shows', async ({ page }, testInfo) => {
      await mockHr(page, { fail: true })
      await new AutoCorePage(page, '').navigate(`/hr/clock?view=month&month=${prevMonth}`)
      await expect(page.getByRole('alert').filter({ hasText: 'Anwesenheit nicht verfügbar' }).first()).toBeVisible()
      await testInfo.attach(`hr-clock-month-error-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  })
}

test('WHEN exporting THEN both CSVs carry days, absences, holiday work and month totals (AUT-3015)', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  await mockHr(page)
  await new AutoCorePage(page, '').navigate(`/hr/clock?view=month&month=${prevMonth}`)
  await expect(page.getByRole('region', { name: 'Monatsauswertung' }).getByText('Anna Leiter').first()).toBeVisible()
  const days = await readDownload(page, 'month-attendance-export')
  expect(days.name).toBe(`anwesenheit_monat_${prevMonth}.csv`)
  expect(days.csv).toContain('Personalnummer;Name;Datum;Wochentag;Beginn;Ende;Pause (h);Arbeit (h);Abwesenheitsart;Abwesenheit (h);Feiertag;Sonntag;Stunden 20–6 Uhr;Hinweis')
  expect(days.csv).toMatch(new RegExp(`;Anna Leiter;${prevMonth}-03;\\p{L}+;07:20;17:00;0,50;9,17;`, 'u'))
  expect(days.csv).toMatch(/;Testfeiertag;(ja|nein);0,00;Arbeit am Feiertag;\r\n/)
  expect(days.csv).toContain(';Urlaub;8,00;')
  const totals = await readDownload(page, 'month-attendance-export-totals')
  expect(totals.name).toBe(`anwesenheit_summen_${prevMonth}.csv`)
  expect(totals.csv).toContain(';Anna Leiter;17,17;0,50;')
  expect(errors).toEqual([])
  await testInfo.attach('hr-clock-month-export-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test.describe('payroll days on a phone', () => {
  test.use({ viewport: { width: 375, height: 800 } })

  test('WHEN a name is opened THEN its days show absence, holiday and hints (AUT-3015)', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await mockHr(page)
    await new AutoCorePage(page, '').navigate(`/hr/clock?view=month&month=${prevMonth}`)
    const region = page.getByRole('region', { name: 'Monatsauswertung' })
    await region.getByRole('button', { name: 'Anna Leiter' }).click()
    const days = region.getByTestId('month-day')
    await expect(days.filter({ hasText: 'Arbeit am Feiertag' })).toContainText('Testfeiertag')
    await expect(days.filter({ hasText: 'Urlaub' })).toContainText('Abwesenheit 8:00')
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await days.last().scrollIntoViewIfNeeded()
    await testInfo.attach('hr-clock-month-payroll-days-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test('AUT-3011 WHEN a complete day is longer than 12 h THEN the month does not count it as incomplete', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  const flag = { needsReview: true }
  const long = [event('l1', ANNA.id, 'CLOCK_IN', 10, '06:00', flag), event('l2', ANNA.id, 'CLOCK_OUT', 10, '21:00', flag)]
  await mockHr(page, { events: long, totals: [total(ANNA.id, 10, 900)] })
  await page.setViewportSize({ width: 375, height: 800 })
  await new AutoCorePage(page, '').navigate(`/hr/clock?view=month&month=${prevMonth}`)
  await expect(page.getByRole('region', { name: 'Monatsauswertung' }).getByText('15:00').first()).toBeVisible()
  await expect(page.getByTestId('month-incomplete')).toHaveCount(0)
  expect(errors).toEqual([])
  await testInfo.attach('hr-clock-month-long-shift-complete-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('WHEN a night shift 22:00-06:00 with break is exported THEN month and CSV show 2:00 h, 5:30 h and 7:30 h (AUT-2997)', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  const night = [
    event('n1', ANNA.id, 'CLOCK_IN', 8, '22:00'),
    event('n2', ANNA.id, 'PAUSE', 9, '02:00'),
    event('n3', ANNA.id, 'CLOCK_IN', 9, '02:30'),
    event('n4', ANNA.id, 'CLOCK_OUT', 9, '06:00'),
  ]
  await mockHr(page, {
    events: night,
    totals: [
      total(ANNA.id, 8, 120, 0, [{ ...shift(8, '22:00', '22:00', 120), endAt: at(9, '00:00') }], 120),
      total(ANNA.id, 9, 330, 30, [shift(9, '00:00', '06:00', 330, 30)], 330),
    ],
  })
  await new AutoCorePage(page, '').navigate(`/hr/clock?view=month&month=${prevMonth}`)
  const region = page.getByRole('region', { name: 'Monatsauswertung' })
  await expect(region.getByText('7:30').first()).toBeVisible()
  await expect(page.getByTestId('month-incomplete')).toHaveCount(0)
  await testInfo.attach('hr-clock-month-night-shift-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  const { csv } = await readDownload(page, 'month-attendance-export')
  expect(csv).toMatch(new RegExp(`;Anna Leiter;${prevMonth}-08;\\p{L}+;22:00;24:00;0,00;2,00;[^\\r]*;2,00;`, 'u'))
  expect(csv).toMatch(new RegExp(`;Anna Leiter;${prevMonth}-09;\\p{L}+;00:00;06:00;0,50;5,50;[^\\r]*;5,50;`, 'u'))
  expect(errors).toEqual([])
})

test('WHEN a shift crosses the month change THEN each month shows its own share (AUT-2997)', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  // Shift: last day of the month before last, 22:00 -> first day of last month, 06:00 (Vienna).
  const first = new Date(Date.UTC(Y, M - 3, 1))
  const lastDayOfFirst = new Date(Date.UTC(Y, M - 2, 0))
  const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  const [firstMonth, secondMonth] = [monthKey(first), prevMonth]
  const lastDay = lastDayOfFirst.getUTCDate()
  const stamp = (y: number, m: number, d: number, time: string) => {
    const [hour, minute] = time.split(':').map(Number)
    return zonedWallClockToUtc(ZONE, y, m, d, hour, minute).toISOString()
  }
  const inAt = stamp(first.getUTCFullYear(), first.getUTCMonth() + 1, lastDay, '22:00')
  const outAt = stamp(prevYear, prevMonthNo, 1, '06:00')
  const ev = (id: string, type: string, occurredAt: string) => ({ ...event(id, ANNA.id, type, 1, '00:00'), occurredAt, createdAt: occurredAt })
  const shift = [ev('m1', 'CLOCK_IN', inAt), ev('m2', 'CLOCK_OUT', outAt)]
  const midnight = stamp(prevYear, prevMonthNo, 1, '00:00')
  const day = (m: string, d: number, minutes: number, startAt: string, endAt: string) => ({
    employeeId: ANNA.id, day: `${m}-${String(d).padStart(2, '0')}`, workMinutes: minutes, pauseMinutes: 0, doctorMinutes: 0, nightMinutes: 0, breakMissing: false, incomplete: false,
    shifts: [{ startAt, endAt, workMinutes: minutes, pauseMinutes: 0, doctorMinutes: 0, running: false }],
  })
  await mockHr(page, {
    byMonth: {
      [firstMonth]: { events: [shift[0]], totals: [day(firstMonth, lastDay, 120, inAt, midnight)] },
      [secondMonth]: { events: [shift[1]], totals: [day(secondMonth, 1, 360, midnight, outAt)] },
    },
  })
  const region = page.getByRole('region', { name: 'Monatsauswertung' })
  const nav = new AutoCorePage(page, '')
  await nav.navigate(`/hr/clock?view=month&month=${firstMonth}`)
  await expect(region.getByText('2:00').first()).toBeVisible()
  await expect(page.getByTestId('month-incomplete')).toHaveCount(0)
  await testInfo.attach('hr-clock-month-month-change-first-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  await nav.navigate(`/hr/clock?view=month&month=${secondMonth}`)
  await expect(region.getByText('6:00').first()).toBeVisible()
  await expect(page.getByTestId('month-incomplete')).toHaveCount(0)
  await testInfo.attach('hr-clock-month-month-change-second-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('WHEN ACCOUNTING opens the month view on a phone THEN totals and CSV show without controls or forbidden requests (AUT-3018)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
  const errors = collectErrors(page)
  await mockHr(page)
  const forbidden: string[] = []
  const deny = (route: import('@playwright/test').Route) => {
    forbidden.push(route.request().url())
    return route.fulfill(json({ statusCode: 403, message: 'Missing permission for this operation.' }, 403))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), deny)
  await page.route(/\/api\/hr\/(me|me\/clock)(\?.*)?$/, deny)
  await page.route(/\/api\/hr\/attendance\/report-context/, (route) =>
    route.fulfill(json({ timezone: ZONE, employees: [ANNA, BERND].map((member) => ({ ...member, isActive: true })) })),
  )
  await new AutoCorePage(page, '').navigate(`/hr/clock?view=month&month=${prevMonth}`)

  const region = page.getByRole('region', { name: 'Monatsauswertung' })
  await expect(region.getByText('17:10').first()).toBeVisible()
  await region.getByRole('button', { name: 'Anna Leiter' }).click()
  await expect(region.getByTestId('month-day').first()).toBeVisible()
  await expect(region.getByRole('button', { name: /^\d{2}\.\d{2}\.\d{4}/ })).toHaveCount(0)
  await expect(page.getByTestId('hr-clock-manager-actions')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Mitarbeiter', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('month-attendance-export')).toBeEnabled()
  await expectNoPageScroll(page)
  await testInfo.attach('hr-clock-month-accounting-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  expect(forbidden).toEqual([])
  expect(errors).toEqual([])
})

test.describe('Zeiterfassung month days at 375px (AUT-3017)', () => {
  test.use({ viewport: { width: 375, height: 800 } })

  test('WHEN an employee with three incomplete days is expanded and a day opened THEN Back returns to the same month', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await mockHr(page, {
      calendar: [],
      events: [event('d1', ANNA.id, 'CLOCK_IN', 10, '08:00')],
      totals: [
        total(ANNA.id, 9, 480, 30, [shift(9, '07:30', '16:00', 480, 30)]),
        ...[10, 11, 12].map((day) => ({ ...total(ANNA.id, day, 0), incomplete: true })),
      ],
    })
    await new AutoCorePage(page, '').navigate(`/hr/clock?view=month&month=${prevMonth}`)
    const region = page.getByRole('region', { name: 'Monatsauswertung' })
    await region.getByRole('button', { name: 'Anna Leiter' }).click()

    const days = region.getByTestId('month-day')
    await expect(days).toHaveCount(4)
    await expect(days.filter({ hasText: 'Unvollständig' })).toHaveCount(3)
    await expect(days.last()).not.toContainText('Unvollständig')
    await expectNoPageScroll(page)
    await testInfo.attach('hr-clock-month-days-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await days.nth(1).click()
    await expect(page).toHaveURL(new RegExp(`day=${prevMonth}-11`))
    await expect(page).toHaveURL(new RegExp(`employee=${ANNA.id}`))

    await page.goBack()
    await expect(page.getByTestId('month-attendance-label')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`view=month&month=${prevMonth}`))
    await expect(days).toHaveCount(4)
    expect(errors).toEqual([])
  })
})

for (const width of [1280, 375]) {
  test.describe(`Zeiterfassung month short breaks at ${width}px (AUT-3009)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 800 : 900 } })

    test('WHEN days have a too short break THEN the month counts and links them and the CSV marks them', async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      await mockHr(page, {
        daySummary: { workMinutes: 600, pauseMinutes: 1, doctorMinutes: 0, runningSince: null, breakMissing: true },
        totals: [
          { ...total(ANNA.id, 3, 600, 1, [shift(3, '07:20', '17:00', 600, 1)]), breakMissing: true },
          { ...total(ANNA.id, 4, 600, 29, [shift(4, '08:00', '16:00', 600, 29)]), breakMissing: true },
          total(BERND.id, 3, 600, 30, [shift(3, '08:00', '16:00', 600, 30)]),
        ],
      })
      await new AutoCorePage(page, '').navigate(`/hr/clock?view=month&month=${prevMonth}`)
      const hint = page.getByTestId('month-short-break')
      await expect(hint).toHaveCount(1)
      await expect(hint.getByRole('link')).toHaveCount(2)
      await hint.scrollIntoViewIfNeeded()
      await expectNoPageScroll(page)
      await testInfo.attach(`hr-clock-month-short-break-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      const { csv } = await readDownload(page, 'month-attendance-export')
      expect(csv).toMatch(new RegExp(`;Anna Leiter;${prevMonth}-03;\\p{L}+;07:20;17:00;0,02;10,00;[^\\r]*;Pause zu kurz: 0:01 von 0:30 h`, 'u'))
      const totals = await readDownload(page, 'month-attendance-export-totals')
      expect(totals.csv).toMatch(/;Anna Leiter;20,00;0,50;[^\r]*;2;(\r|$)/)

      const link = hint.getByRole('link').first()
      await expect.poll(async () => Math.round((await link.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await link.click()
      await expect(page).toHaveURL(new RegExp(`employee=${ANNA.id}&day=${prevMonth}-03`))
      await expect(page.getByLabel('Anwesenheitstag')).toBeVisible()
      await expect(page.getByTestId('summary-break-missing').last()).toHaveText('Pause zu kurz: 0:01 von 0:30 h')
      await page.getByTestId('summary-break-missing').last().scrollIntoViewIfNeeded()
      await testInfo.attach(`hr-clock-month-short-break-day-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
