import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { formatLocalDateInZone, zonedWallClockToUtc } from '../src/lib/format/timezone'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/**
 * AUT-1384: the attendance CSV names employee and day in every row and in the file name.
 * The day comes from the real clock in the tenant time zone, never from a literal.
 */
const ZONE = 'Europe/Vienna'
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const today = formatLocalDateInZone(new Date(), ZONE)
const at = (time: string) => {
  const [year, month, date] = today.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return zonedWallClockToUtc(ZONE, year, month, date, hour, minute).toISOString()
}

const event = (id: string, type: string, time: string, note: string | null) => ({
  id,
  employeeId: EMPLOYEE_ID,
  type,
  source: 'MANAGER',
  occurredAt: at(time),
  note,
  createdAt: at(time),
  correctsEventId: null,
  voided: false,
  voidReason: null,
  voidedAt: null,
  needsReview: false,
})

async function mockHr(page: Page, events: ReturnType<typeof event>[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: ZONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] })),
  )
  await page.route(new RegExp(`/api/hr/attendance/${EMPLOYEE_ID}/clock`), (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  // AUT-3027: the export names the home site of the employee.
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/attendance/home-sites'), (route) =>
    route.fulfill(json({ sites: [{ id: 'grz', name: 'Graz' }], employees: [{ employeeId: EMPLOYEE_ID, siteId: 'grz', siteName: 'Graz' }] })),
  )
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/day-totals/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance(\?.*)?$/, (route) => route.fulfill(json(events)))
  await page.route(/\/api\/hr\/attendance\/summary/, (route) => route.fulfill(json({ workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false })))
}

test.describe('Attendance CSV (AUT-1384)', () => {
  test('WHEN the manager exports the day THEN every row has employee, day and home site (columns hidden in the table) and the file name names both', async ({ page }, testInfo) => {
    const problems: string[] = []
    page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()) })
    page.on('response', (response) => { if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`) })
    await mockHr(page, [event('in', 'CLOCK_IN', '07:20', 'Früh'), event('pause', 'PAUSE', '12:00', null)])
    await new AutoCorePage(page, '').navigate('/hr/clock')
    await expect(page.getByRole('heading', { name: 'Team-Anwesenheit' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Scrollbare Tabelle' }).getByText('07:20')).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Mitarbeiter' })).toHaveCount(0)

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: deCommon.dataTable.exportCsv }).click()
    const download = await downloadPromise
    const lines = readFileSync((await download.path())!, 'utf8').replace(/^\uFEFF/, '').split('\r\n').filter(Boolean)

    expect(download.suggestedFilename()).toBe(`anwesenheit_thomas-brunner_${today}.csv`)
    expect(lines[0]).toBe('Mitarbeiter;Datum;Zeit;Ereignis;Quelle;Notiz;Standort')
    expect(lines).toHaveLength(3)
    expect(lines[1].startsWith(`Thomas Brunner;${today};07:20;`)).toBe(true)
    expect(lines[2].startsWith(`Thomas Brunner;${today};12:00;`)).toBe(true)
    expect(lines[1].endsWith(';Graz')).toBe(true)
    expect(lines[2].endsWith(';Graz')).toBe(true)
    expect(problems).toEqual([])

    await page.getByTestId('data-table-toolbar-actions').getByRole('button', { name: deCommon.dataTable.columns }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Mitarbeiter' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Datum' }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('columnheader', { name: 'Mitarbeiter' })).toBeVisible()
    await page.getByRole('columnheader', { name: 'Datum' }).scrollIntoViewIfNeeded()
    await expect(page.getByRole('cell', { name: 'Thomas Brunner' })).toHaveCount(2)
    await testInfo.attach('attendance-csv-employee-day-de', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
