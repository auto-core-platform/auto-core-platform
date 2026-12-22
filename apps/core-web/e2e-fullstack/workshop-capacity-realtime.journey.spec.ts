import { expect, request, test, type APIRequestContext, type Page } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { authHeaders } from './workshop-checkout-invoice.flow.support.ts'

/**
 * The Monday at least a week ahead, derived from the clock: the first day of that capacity week, shown by default. A
 * week that runs into the next year is skipped, because the holiday hint would then still name the other year.
 */
function nextMonday() {
  const day = new Date(Date.now() + 7 * 86_400_000)
  day.setUTCDate(day.getUTCDate() + ((1 - day.getUTCDay() + 7) % 7))
  if (new Date(day.getTime() + 6 * 86_400_000).getUTCFullYear() !== day.getUTCFullYear()) day.setUTCDate(day.getUTCDate() + 7)
  return day.toISOString().slice(0, 10)
}

/** "2 von 3 Mechanikern · 17 h verfügbar" of the first shown day; null while nothing is shown. */
async function firstDayStaffing(page: Page) {
  const text = await page.getByTestId('capacity-day-staffing').first().textContent()
  const match = /(\d+) von (\d+) Mechaniker.*?· ([\d,]+) h/.exec(text ?? '')
  return match ? { present: Number(match[1]), count: Number(match[2]), hours: match[3] } : null
}

type OpeningHour = {
  weekday: number
  isClosed: boolean
  openTime: string
  closeTime: string
  breakStart?: string | null
  breakEnd?: string | null
}

/** The current workshop settings, reduced to the fields the PUT accepts (a null break is left out). */
async function readSettings(api: APIRequestContext, headers: Record<string, string>) {
  const response = await api.get('/api/workshop/settings', { headers })
  expect(response.ok(), await response.text()).toBeTruthy()
  const current = (await response.json()) as {
    timezone: string
    slotMinutes: number
    holidayCountryIso: string
    holidaySubdivisionCode: string | null
    openingHours: OpeningHour[]
  }
  return {
    timezone: current.timezone,
    slotMinutes: current.slotMinutes,
    holidayCountryIso: current.holidayCountryIso,
    holidaySubdivisionCode: current.holidaySubdivisionCode ?? null,
    openingHours: current.openingHours.map(({ weekday, isClosed, openTime, closeTime, breakStart, breakEnd }) => ({
      weekday,
      isClosed,
      openTime,
      closeTime,
      ...(breakStart && breakEnd ? { breakStart, breakEnd } : {}),
    })),
  }
}

type ScheduleDay = { weekday: number; isWorking: boolean; startTime: string | null; endTime: string | null; breakMinutes: number }

/** Shortens the Monday of the employee's current work schedule version to 08:00-12:00. */
async function shortenMonday(api: APIRequestContext, headers: Record<string, string>, employeeId: string) {
  const url = `/api/hr/employees/${employeeId}/work-schedule`
  const read = await api.get(url, { headers })
  expect(read.ok(), await read.text()).toBeTruthy()
  const { current } = (await read.json()) as { current: { id: string; days: ScheduleDay[] } }
  const days = current.days.map(({ weekday, isWorking, startTime, endTime, breakMinutes }) =>
    weekday === 1
      ? { weekday, isWorking: true, startTime: '08:00', endTime: '12:00', breakMinutes: 0 }
      : { weekday, isWorking, startTime, endTime, breakMinutes },
  )
  const updated = await api.patch(`${url}/${current.id}`, { headers, data: { days } })
  expect(updated.ok(), await updated.text()).toBeTruthy()
}

/**
 * AUT-3829: the capacity page of a second session follows the first session over the live connection, without reload:
 * new mechanic, new bay, work schedule, opening hours, sick note and closing day. The fixture tenant is shared (one
 * mechanic without schedule, one bay), so every change is undone in `finally`. Available hours of a day are the
 * mechanics' hours, capped by the opening window times the number of bays.
 */
for (const viewport of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`advisor B's open capacity page follows staffing changes of advisor A without reload at ${viewport.name} px`, async ({ browser }, testInfo) => {
    const headers = authHeaders(loadE2eFullstackFixture())
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
    const page = await context.newPage()
    const advisorA = await request.newContext({ baseURL: `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}` })
    const monday = nextMonday()
    const failures: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') failures.push(message.text())
    })
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) failures.push(`${response.status()} ${response.url()}`)
    })
    const undo: (() => Promise<unknown>)[] = []
    const shot = async (name: string) => {
      await page.getByTestId('capacity-day-staffing').first().scrollIntoViewIfNeeded()
      await testInfo.attach(`${name}-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    }
    try {
      await page.goto(`/workshop/capacity?week=${monday}`)
      // One mechanic (9,5 h) and one bay.
      await expect.poll(() => firstDayStaffing(page)).toEqual({ present: 1, count: 1, hours: '9,5' })
      await expect(page.getByTestId('holidays-missing')).toBeVisible()
      await page.evaluate(() => {
        ;(window as unknown as { __noReload?: boolean }).__noReload = true
      })

      const created = await advisorA.post('/api/employees', {
        headers,
        data: { name: `Pilot customer mechanic ${Date.now().toString().slice(-6)}`, role: 'MECHANIC' },
      })
      expect(created.ok(), await created.text()).toBeTruthy()
      const employeeId = ((await created.json()) as { id: string }).id
      undo.push(() => advisorA.patch(`/api/employees/${employeeId}`, { headers, data: { isActive: false } }))
      // The second mechanic adds 8,5 h on a Monday, but one bay caps the day at 9,5 h.
      await expect.poll(() => firstDayStaffing(page)).toEqual({ present: 2, count: 2, hours: '9,5' })
      await shot('capacity-new-mechanic-without-reload')

      const bayName = `Pilot customer bay ${Date.now().toString().slice(-6)}`
      const bay = await advisorA.post('/api/bays', { headers, data: { name: bayName } })
      expect(bay.ok(), await bay.text()).toBeTruthy()
      const bayId = ((await bay.json()) as { id: string }).id
      undo.push(() => advisorA.patch(`/api/bays/${bayId}`, { headers, data: { isActive: false } }))
      await expect.poll(() => firstDayStaffing(page)).toEqual({ present: 2, count: 2, hours: '18' })
      await expect(page.getByText(bayName).first()).toBeVisible()
      await page.getByText(bayName).first().scrollIntoViewIfNeeded()
      await testInfo.attach(`capacity-new-bay-without-reload-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await shortenMonday(advisorA, headers, employeeId)
      await expect.poll(() => firstDayStaffing(page)).toEqual({ present: 2, count: 2, hours: '13,5' })
      await shot('capacity-work-schedule-without-reload')

      const settings = await readSettings(advisorA, headers)
      const shortMonday = await advisorA.put('/api/workshop/settings', {
        headers,
        data: {
          ...settings,
          openingHours: settings.openingHours.map((hour) =>
            hour.weekday === 1 ? { weekday: 1, isClosed: false, openTime: '07:30', closeTime: '12:00' } : hour,
          ),
        },
      })
      expect(shortMonday.ok(), await shortMonday.text()).toBeTruthy()
      undo.push(() => advisorA.put('/api/workshop/settings', { headers, data: settings }))
      // 4,5 h for the mechanic without schedule plus 4 h for the new one.
      await expect.poll(() => firstDayStaffing(page)).toEqual({ present: 2, count: 2, hours: '8,5' })
      await expect(page.getByText('07:30 – 12:00').first()).toBeVisible()
      await shot('capacity-opening-hours-without-reload')

      const sick = await advisorA.post('/api/hr/leave', {
        headers,
        data: { employeeId, startOn: monday, endOn: monday, leaveType: 'SICK' },
      })
      expect(sick.ok(), await sick.text()).toBeTruthy()
      const leaveId = ((await sick.json()) as { id: string }).id
      undo.push(() => advisorA.post(`/api/hr/leave/${leaveId}/cancel`, { headers, data: { reason: 'e2e cleanup' } }))
      await expect.poll(() => firstDayStaffing(page)).toEqual({ present: 1, count: 2, hours: '4,5' })
      await shot('capacity-sick-note-without-reload')

      const shownDays = await page.getByTestId('capacity-day-staffing').count()
      const holiday = await advisorA.post('/api/workshop/holidays', {
        headers,
        data: { name: 'E2E Schließtag', observedOn: monday },
      })
      expect(holiday.ok(), await holiday.text()).toBeTruthy()
      const holidayId = ((await holiday.json()) as { id: string }).id
      undo.push(() => advisorA.delete(`/api/workshop/holidays/${holidayId}`, { headers }))
      // A closed day shows no staffing: one line less.
      await expect(page.getByTestId('capacity-day-staffing')).toHaveCount(shownDays - 1)
      await expect(page.getByText('E2E Schließtag').first()).toBeVisible()
      await expect(page.getByTestId('holidays-missing')).toHaveCount(0)
      await testInfo.attach(`capacity-closing-day-without-reload-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
      expect(failures).toEqual([])
    } finally {
      for (const step of undo.reverse()) await step()
      await advisorA.dispose()
      await context.close()
    }
  })
}
