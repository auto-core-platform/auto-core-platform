import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { formatLocalDateInZone, zonedWallClockToUtc } from '../src/lib/format/timezone'

/**
 * AUT-1377: the workshop manager adds a forgotten clock-out with time and note, cancels a wrong entry with a reason
 * (the original stays visible), and checks and corrects shifts the auto-close job closed. Invalid sequences show a
 * German error. Dates come from the real clock in the tenant time zone, never from literals.
 */
const ZONE = 'Europe/Vienna'
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const viennaDate = (iso: string | Date) => formatLocalDateInZone(new Date(iso), ZONE)
const isoOffset = (days: number) => viennaDate(new Date(Date.now() + days * 86_400_000))

/** Vienna wall clock of a day as an ISO instant. */
function atVienna(day: string, time: string): string {
  const [year, month, date] = day.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return zonedWallClockToUtc(ZONE, year, month, date, hour, minute).toISOString()
}

type Row = {
  id: string
  employeeId: string
  type: string
  source: string
  occurredAt: string
  note: string | null
  createdAt: string
  correctsEventId: string | null
  voided: boolean
  voidReason: string | null
  voidedAt: string | null
  needsReview: boolean
}

const row = (overrides: Partial<Row> & Pick<Row, 'id' | 'type' | 'occurredAt'>): Row => ({
  employeeId: EMPLOYEE_ID,
  source: 'SELF',
  note: null,
  createdAt: overrides.occurredAt,
  correctsEventId: null,
  voided: false,
  voidReason: null,
  voidedAt: null,
  needsReview: false,
  ...overrides,
})

async function mockHr(page: Page, events: Row[], handlers: { onPunch?: (body: Record<string, unknown>) => { status: number; body: unknown } | void } = {}) {
  const today = isoOffset(0)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { id: EMPLOYEE_ID, name: 'Werkstattleiter', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: ZONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] })),
  )
  await page.route(/\/api\/hr\/attendance\/summary/, (route) =>
    route.fulfill(json({ workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false })),
  )
  await page.route(new RegExp(`/api/hr/attendance/${EMPLOYEE_ID}/clock`), (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_IN', lastEvent: null, todayEvents: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Werkstattleiter', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/hr\/leave(\?.*)?$/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/day-totals/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance(\?.*)?$/, async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>
      const answer = handlers.onPunch?.(body)
      if (answer) return route.fulfill(json(answer.body, answer.status))
      const created = row({ id: `new-${events.length}`, type: String(body.type), source: 'MANAGER', occurredAt: String(body.occurredAt), note: String(body.note) })
      events.push(created)
      return route.fulfill(json({ state: 'CLOCKED_IN', event: created }, 201))
    }
    const url = new URL(request.url())
    const from = url.searchParams.get('from') ?? today
    const to = url.searchParams.get('to') ?? today
    return route.fulfill(json(events.filter((event) => viennaDate(event.occurredAt) >= from && viennaDate(event.occurredAt) <= to)))
  })
}

/** 07:20 to 16:20 without a break: 9:00 h work. */
const shiftRows = (day: string): Row[] => [
  row({ id: 'in', type: 'CLOCK_IN', occurredAt: atVienna(day, '07:20') }),
  row({ id: 'out', type: 'CLOCK_OUT', occurredAt: atVienna(day, '16:20') }),
]

/** Totals before and after the break exists, as the API reports them. */
async function mockShiftTotals(page: Page, events: Row[]) {
  await page.route(/\/api\/hr\/attendance\/summary/, (route) => {
    const withBreak = events.some((event) => event.type === 'PAUSE')
    return route.fulfill(json({ workMinutes: withBreak ? 510 : 540, pauseMinutes: withBreak ? 30 : 0, doctorMinutes: 0, runningSince: null, breakMissing: !withBreak }))
  })
}

async function openClockOn(page: Page, day: string) {
  await new AutoCorePage(page, '').navigate(`/hr/clock?day=${day}`)
  await expect(page.getByRole('heading', { name: 'Team-Anwesenheit' })).toBeVisible()
}

async function openClock(page: Page) {
  await new AutoCorePage(page, '').navigate('/hr/clock')
  await expect(page.getByRole('heading', { name: 'Team-Anwesenheit' })).toBeVisible()
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  const w = viewport.width
  test.describe(`Zeiterfassung corrections at ${w}px (AUT-1377)`, () => {
    test.use({ viewport })

    test('WHEN the manager adds yesterday 16:30 as Gehen with a note although the employee is clocked in today THEN the request carries the tenant time and the entry shows', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const yesterday = isoOffset(-1)
      const events: Row[] = [row({ id: 'in-today', type: 'CLOCK_IN', occurredAt: atVienna(isoOffset(0), '06:00') })]
      let sent: Record<string, unknown> | null = null
      await mockHr(page, events, { onPunch: (body) => { sent = body } })
      await openClock(page)

      await page.getByTestId('attendance-add-entry').click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await expect(dialog.getByRole('button', { name: 'Nachtragen' })).toBeDisabled()
      if (w === 375) await expectNoPageScroll(page)
      await dialog.getByLabel('Art').selectOption('CLOCK_OUT')
      await dialog.getByLabel('Datum').fill(yesterday)
      await dialog.getByLabel('Uhrzeit').fill('16:30')
      await dialog.getByLabel('Notiz').fill('Freitag vergessen auszustempeln')
      await dialog.getByRole('button', { name: 'Nachtragen' }).click()

      await expect.poll(() => sent).not.toBeNull()
      expect(sent).toMatchObject({ employeeId: EMPLOYEE_ID, type: 'CLOCK_OUT', note: 'Freitag vergessen auszustempeln' })
      expect((sent as unknown as Record<string, unknown>).occurredAt).toBe(atVienna(yesterday, '16:30'))

      // The open dialog keeps the focus, so a date typed before it closes never reaches the day field.
      await expect(dialog).toBeHidden()
      await page.getByLabel('Anwesenheitstag').fill(yesterday)
      await expect(page.getByText('Freitag vergessen auszustempeln')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Korrigieren' }).first()).toBeVisible()
      await attach(page, testInfo, `attendance-backdated-clock-out-de-${w}`)
      expect(problems).toEqual([])
    })

    test('AUT-2593 WHEN the employee is clocked out and "Nachtragen" opens without a note THEN Art is "Kommen", the button is disabled and "Notiz fehlt" stands under it', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockHr(page, [])
      await openClock(page)

      await page.getByTestId('attendance-add-entry').click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await expect(dialog.getByLabel('Art')).toHaveValue('CLOCK_IN')
      const submit = dialog.getByRole('button', { name: 'Nachtragen' })
      await expect(submit).toBeDisabled()
      // 00:00 today is never in the future; 08:00 was, between 22:00 and 06:00 UTC (CI run after Vienna midnight).
      await dialog.getByLabel('Uhrzeit').fill('00:00')
      const reason = dialog.getByTestId('disabled-reason')
      await expect(reason).toHaveText('Notiz fehlt')
      await expect(submit).toHaveAttribute('aria-describedby', (await reason.getAttribute('id'))!)
      await expect(dialog.getByLabel('Notiz')).toHaveAttribute('aria-required', 'true')
      await expect(dialog.locator('label[for="entry-reason"]')).toHaveClass(/after:content-/)
      const box = (await submit.boundingBox())!
      expect((await reason.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height - 1)
      if (w === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `attendance-add-note-missing-de-${w}`)
      await dialog.getByLabel('Notiz').fill('Vergessen')
      await expect(submit).toBeEnabled()
      await expect(reason).toHaveCount(0)
      expect(problems).toEqual([])
    })

    test('AUT-2398 WHEN the manager adds, corrects and cancels an entry THEN dialogs name the employee, show the original entry and the toast names person, type and time', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const yesterday = isoOffset(-1)
      const dayMonth = `${yesterday.slice(8, 10)}.${yesterday.slice(5, 7)}.`
      const events: Row[] = [row({ id: 'auto', type: 'CLOCK_OUT', source: 'AUTO_SHIFT_CLOSE', occurredAt: atVienna(isoOffset(0), '05:59') })]
      await mockHr(page, events, { onPunch: () => undefined })
      await openClock(page)

      await page.getByTestId('attendance-add-entry').click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await expect(dialog.getByRole('heading', { name: 'Stempelung nachtragen – Werkstattleiter' })).toBeVisible()
      await attach(page, testInfo, `attendance-add-dialog-names-employee-de-${w}`)
      await dialog.getByLabel('Art').selectOption('PAUSE')
      await dialog.getByLabel('Datum').fill(yesterday)
      await dialog.getByLabel('Von').fill('12:00')
      await dialog.getByLabel('Bis').fill('12:30')
      await dialog.getByLabel('Notiz').fill('vergessen')
      await page.route(/\/api\/hr\/attendance\/break/, (route) => route.fulfill(json({ state: 'CLOCKED_IN', event: events[0] }, 201)))
      await dialog.getByRole('button', { name: 'Nachtragen' }).click()
      await expect(page.getByText(`Werkstattleiter: Pause 12:00–12:30 am ${dayMonth} nachgetragen`)).toBeVisible()
      await attach(page, testInfo, `attendance-add-toast-names-employee-de-${w}`)

      await page.getByRole('button', { name: 'Korrigieren' }).first().click()
      await expect(dialog.getByRole('heading', { name: 'Stempelung korrigieren – Werkstattleiter' })).toBeVisible()
      await expect(dialog.getByTestId('attendance-entry-original')).toContainText('Original: Gehen 05:59')
      await expect(dialog.getByTestId('attendance-entry-original')).toContainText('Automatischer Schichtabschluss')
      await attach(page, testInfo, `attendance-correct-dialog-original-de-${w}`)
      await dialog.getByRole('button', { name: 'Abbrechen' }).click()

      await page.getByRole('button', { name: 'Stornieren' }).first().click()
      await expect(dialog.getByRole('heading', { name: 'Stempelung stornieren – Werkstattleiter' })).toBeVisible()
      await expect(dialog.getByTestId('attendance-entry-original')).toContainText('Original: Gehen 05:59')
      await attach(page, testInfo, `attendance-cancel-dialog-original-de-${w}`)
      expect(problems).toEqual([])
    })

    test('AUT-2397 WHEN the manager corrects an entry to a time later today THEN the time field shows the error and nothing is sent', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const today = isoOffset(0)
      const events: Row[] = [row({ id: 'in-today', type: 'CLOCK_IN', occurredAt: atVienna(today, '00:05') })]
      await mockHr(page, events)
      let corrected = false
      await page.route(/\/api\/hr\/attendance\/in-today\/correct$/, (route) => {
        corrected = true
        return route.fulfill(json({}, 400))
      })
      // Fixed "now" at 12:00 Vienna today keeps the future time deterministic around midnight.
      await page.clock.setFixedTime(new Date(atVienna(today, '12:00')))
      await openClock(page)

      await page.getByRole('button', { name: 'Korrigieren' }).first().click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await dialog.getByLabel('Uhrzeit').fill('13:30')
      await dialog.getByLabel('Grund').fill('Tippfehler')
      await expect(dialog.getByText('Uhrzeit liegt in der Zukunft')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Korrigieren' })).toBeDisabled()
      if (w === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `attendance-correct-future-time-error-de-${w}`)
      expect(corrected).toBe(false)

      await dialog.getByLabel('Uhrzeit').fill('11:30')
      await expect(dialog.getByText('Uhrzeit liegt in der Zukunft')).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Korrigieren' })).toBeEnabled()

      await dialog.getByLabel('Datum', { exact: true }).fill(isoOffset(1).split('-').reverse().join('.'))
      await expect(dialog.getByText('Datum liegt in der Zukunft')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Korrigieren' })).toBeDisabled()
      if (w === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `attendance-correct-future-date-blocked-de-${w}`)
      expect(corrected).toBe(false)
      expect(problems).toEqual([])
    })

    if (viewport.width !== 375) {
      test('WHEN a wrong entry is cancelled with a reason THEN the original stays visible as cancelled with the reason', async ({ page }, testInfo) => {
        const problems = watchForErrors(page)
        const today = isoOffset(0)
        const events: Row[] = [row({ id: 'wrong', type: 'CLOCK_IN', occurredAt: atVienna(today, '05:00'), source: 'MANAGER', note: 'Irrtum' })]
        await mockHr(page, events)
        await page.route(/\/api\/hr\/attendance\/wrong\/cancel$/, async (route) => {
          const body = route.request().postDataJSON() as { reason: string }
          events[0] = { ...events[0], voided: true, voidReason: body.reason, voidedAt: new Date().toISOString() }
          await route.fulfill(json({ state: 'CLOCKED_OUT', event: events[0] }))
        })
        await openClock(page)
  
        await page.getByRole('button', { name: 'Stornieren' }).click()
        const dialog = page.getByTestId('attendance-entry-dialog')
        await expect(dialog.getByRole('button', { name: 'Stornieren' })).toBeDisabled()
        await dialog.getByLabel('Grund').fill('Falsche Person gestempelt')
        await dialog.getByRole('button', { name: 'Stornieren' }).click()
  
        await expect(page.getByTestId('attendance-voided')).toContainText('Falsche Person gestempelt')
        await expect(page.getByText('05:00').first()).toBeVisible()
        await expect(page.getByRole('button', { name: 'Stornieren' })).toHaveCount(0)
        await attach(page, testInfo, `attendance-cancelled-original-visible-de-${w}`)
        expect(problems).toEqual([])
      })
    }

    test('AUT-3000 WHEN the manager cancels Kommen while an order task runs THEN the toast names the paused task', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const today = isoOffset(0)
      const events: Row[] = [row({ id: 'wrong', type: 'CLOCK_IN', occurredAt: atVienna(today, '05:00'), source: 'MANAGER', note: 'Irrtum' })]
      await mockHr(page, events)
      await page.route(/\/api\/hr\/attendance\/wrong\/cancel$/, async (route) => {
        events[0] = { ...events[0], voided: true, voidReason: 'Falsche Person gestempelt', voidedAt: new Date().toISOString() }
        await route.fulfill(json({ state: 'CLOCKED_OUT', event: events[0], pausedTasks: [{ id: 'task-1', title: 'Bremsen' }] }))
      })
      await openClock(page)

      await page.getByRole('button', { name: 'Stornieren' }).click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await dialog.getByLabel('Grund').fill('Falsche Person gestempelt')
      await dialog.getByRole('button', { name: 'Stornieren' }).click()

      await expect(page.getByText(/Kommen 05:00 am \d\d\.\d\d\. storniert · Aufgabe Bremsen pausiert/)).toBeVisible()
      await attach(page, testInfo, `attendance-cancel-toast-names-paused-task-de-${w}`)
      expect(problems).toEqual([])
    })

    test('AUT-2399 WHEN the manager cancels a wrong Pause that is followed by Kommen THEN one step cancels both with one reason', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const today = isoOffset(0)
      const events: Row[] = [
        row({ id: 'in-1', type: 'CLOCK_IN', occurredAt: atVienna(today, '00:10') }),
        row({ id: 'pause', type: 'PAUSE', source: 'MANAGER', occurredAt: atVienna(today, '00:20'), note: 'nachgetragen' }),
        row({ id: 'in-2', type: 'CLOCK_IN', source: 'MANAGER', occurredAt: atVienna(today, '00:40'), note: 'nachgetragen' }),
      ]
      await mockHr(page, events)
      let sent: Record<string, unknown> | null = null
      await page.route(/\/api\/hr\/attendance\/pause\/cancel$/, async (route) => {
        sent = route.request().postDataJSON() as Record<string, unknown>
        for (const id of ['pause', 'in-2']) {
          const i = events.findIndex((e) => e.id === id)
          events[i] = { ...events[i], voided: true, voidReason: String(sent.reason), voidedAt: new Date().toISOString() }
        }
        await route.fulfill(json({ state: 'CLOCKED_IN', event: events[1] }))
      })
      await page.clock.setFixedTime(new Date(atVienna(today, '12:00')))
      await openClock(page)

      await page.getByRole('button', { name: 'Stornieren' }).nth(1).click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await expect(dialog.getByLabel('Pause 00:20 + Kommen 00:40 zusammen stornieren')).toBeChecked()
      await dialog.getByLabel('Grund').fill('Falscher Tag')
      if (w === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `attendance-cancel-pair-option-de-${w}`)
      await dialog.getByRole('button', { name: 'Stornieren' }).click()

      await expect.poll(() => sent).toEqual({ reason: 'Falscher Tag', withPartner: true, partnerEventId: 'in-2' })
      await expect(page.getByTestId('attendance-voided')).toHaveCount(2)
      await attach(page, testInfo, `attendance-cancel-pair-done-de-${w}`)
      expect(problems).toEqual([])
    })

    test('AUT-2399 WHEN a single cancel breaks the sequence THEN the message names the blocking entry', async ({ page }, testInfo) => {
      const today = isoOffset(0)
      const events: Row[] = [
        row({ id: 'in-1', type: 'CLOCK_IN', occurredAt: atVienna(today, '00:10') }),
        row({ id: 'pause', type: 'PAUSE', source: 'MANAGER', occurredAt: atVienna(today, '00:20') }),
        row({ id: 'in-2', type: 'CLOCK_IN', source: 'MANAGER', occurredAt: atVienna(today, '00:40') }),
      ]
      await mockHr(page, events)
      await page.route(/\/api\/hr\/attendance\/pause\/cancel$/, (route) =>
        route.fulfill(json({ statusCode: 409, code: 'ATTENDANCE_CANCEL_BREAKS_SEQUENCE', message: 'x', conflictingEventId: 'in-2', conflictingType: 'CLOCK_IN', conflictingAt: '08.12. 00:40' }, 409)),
      )
      await page.clock.setFixedTime(new Date(atVienna(today, '12:00')))
      await openClock(page)

      await page.getByRole('button', { name: 'Stornieren' }).nth(1).click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await dialog.getByLabel('Pause 00:20 + Kommen 00:40 zusammen stornieren').uncheck()
      await dialog.getByLabel('Grund').fill('Falscher Tag')
      await dialog.getByRole('button', { name: 'Stornieren' }).click()

      await expect(dialog.getByRole('alert')).toContainText('Kommen 08.12. 00:40')
      await attach(page, testInfo, `attendance-cancel-conflict-names-entry-de-${w}`)
    })

    test('AUT-2399 WHEN the manager adds a whole shift before a later one THEN the button says why it is disabled and one call carries Kommen and Gehen', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const today = isoOffset(0)
      const yesterday = isoOffset(-1)
      const events: Row[] = [
        row({ id: 'later-in', type: 'CLOCK_IN', occurredAt: atVienna(today, '01:00') }),
        row({ id: 'later-out', type: 'CLOCK_OUT', occurredAt: atVienna(today, '02:00') }),
      ]
      await mockHr(page, events)
      let sent: Record<string, unknown> | null = null
      await page.route(/\/api\/hr\/attendance\/shift$/, async (route) => {
        sent = route.request().postDataJSON() as Record<string, unknown>
        events.push(
          row({ id: 'shift-in', type: 'CLOCK_IN', source: 'MANAGER', occurredAt: String(sent.clockInAt), note: String(sent.note) }),
          row({ id: 'shift-out', type: 'CLOCK_OUT', source: 'MANAGER', occurredAt: String(sent.clockOutAt), note: String(sent.note) }),
        )
        await route.fulfill(json({ state: 'CLOCKED_OUT', event: events[events.length - 1] }, 201))
      })
      await page.clock.setFixedTime(new Date(atVienna(today, '12:00')))
      await openClock(page)

      await page.getByTestId('attendance-add-shift').click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await expect(dialog.getByRole('button', { name: 'Nachtragen' })).toBeDisabled()
      await expect(dialog.getByTestId('attendance-shift-blocker')).toContainText('Datum, Kommen, Gehen und Notiz ausfüllen.')
      if (w === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `attendance-shift-disabled-reason-de-${w}`)

      await dialog.getByLabel('Datum').fill(yesterday)
      await dialog.getByLabel('Kommen').fill('07:00')
      await dialog.getByLabel('Gehen').fill('15:00')
      await dialog.getByLabel('Notiz').fill('Vergessen')
      await dialog.getByRole('button', { name: 'Nachtragen' }).click()

      await expect.poll(() => sent).toMatchObject({ employeeId: EMPLOYEE_ID, note: 'Vergessen', clockInAt: atVienna(yesterday, '07:00'), clockOutAt: atVienna(yesterday, '15:00') })
      await expect(dialog).toHaveCount(0)
      await page.getByLabel('Anwesenheitstag').fill(yesterday)
      await expect(page.getByText('Vergessen').first()).toBeVisible()
      await expect(page.getByText('07:00').first()).toBeVisible()
      await expect(page.getByText('15:00').first()).toBeVisible()
      await attach(page, testInfo, `attendance-shift-added-before-later-de-${w}`)
      expect(problems).toEqual([])
    })

    test('AUT-3005 WHEN the manager enters 22:00–06:00 THEN next day and duration show and Gehen is saved on the next day', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const start = isoOffset(-3)
      const end = isoOffset(-2)
      const events: Row[] = []
      await mockHr(page, events)
      let sent: Record<string, unknown> | null = null
      await page.route(/\/api\/hr\/attendance\/shift$/, async (route) => {
        sent = route.request().postDataJSON() as Record<string, unknown>
        events.push(row({ id: 'night-in', type: 'CLOCK_IN', source: 'MANAGER', occurredAt: String(sent.clockInAt) }))
        await route.fulfill(json({ state: 'CLOCKED_OUT', event: events[0] }, 201))
      })
      await openClock(page)

      await page.getByTestId('attendance-add-shift').click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await dialog.getByLabel('Datum').fill(start)
      await dialog.getByLabel('Kommen').fill('22:00')
      await dialog.getByLabel('Gehen').fill('06:00')
      await dialog.getByLabel('Notiz').fill('Pannendienst')
      const [, month, day] = end.split('-')
      await expect(dialog.getByTestId('attendance-shift-next-day')).toHaveText(`+1 Tag (${day}.${month}.)`)
      await expect(dialog.getByTestId('attendance-shift-duration')).toHaveText(/^Dauer [789]:00 h$/)
      await expect(dialog.getByRole('button', { name: 'Nachtragen' })).toBeEnabled()
      if (w === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `attendance-night-shift-next-day-de-${w}`)

      await dialog.getByRole('button', { name: 'Nachtragen' }).click()
      await expect.poll(() => sent).toMatchObject({ clockInAt: atVienna(start, '22:00'), clockOutAt: atVienna(end, '06:00') })
      await expect(dialog).toHaveCount(0)
      expect(problems).toEqual([])
    })

    test('AUT-3005 WHEN Kommen and Gehen are equal or Gehen lies in the future THEN the shift stays blocked', async ({ page }, testInfo) => {
      const today = isoOffset(0)
      await mockHr(page, [])
      await page.clock.setFixedTime(new Date(atVienna(today, '12:00')))
      await openClock(page)

      await page.getByTestId('attendance-add-shift').click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      const submit = dialog.getByRole('button', { name: 'Nachtragen' })
      await dialog.getByLabel('Datum').fill(isoOffset(-1))
      await dialog.getByLabel('Kommen').fill('08:00')
      await dialog.getByLabel('Gehen').fill('08:00')
      await dialog.getByLabel('Notiz').fill('Test')
      await expect(dialog.getByTestId('attendance-shift-blocker')).toHaveText('Gehen muss nach Kommen liegen.')
      await expect(submit).toBeDisabled()
      await attach(page, testInfo, `attendance-shift-equal-times-blocked-de-${w}`)

      await dialog.getByLabel('Datum').fill(today)
      await dialog.getByLabel('Kommen').fill('22:00')
      await dialog.getByLabel('Gehen').fill('06:00')
      await expect(dialog.getByTestId('attendance-shift-blocker')).toHaveText('Gehen liegt in der Zukunft.')
      await expect(submit).toBeDisabled()
      await attach(page, testInfo, `attendance-shift-future-blocked-de-${w}`)
    })

    test('AUT-2399 WHEN a Kommen+Gehen pair is cancelled with three following shifts THEN both entries are cancelled and the following shifts stay', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const today = isoOffset(0)
      const yesterday = isoOffset(-1)
      const events: Row[] = [
        row({ id: 'a-in', type: 'CLOCK_IN', occurredAt: atVienna(yesterday, '07:00') }),
        row({ id: 'a-out', type: 'CLOCK_OUT', occurredAt: atVienna(yesterday, '15:00') }),
        ...['01', '03', '05'].flatMap((h, i) => [
          row({ id: `f${i}-in`, type: 'CLOCK_IN', occurredAt: atVienna(today, `${h}:00`) }),
          row({ id: `f${i}-out`, type: 'CLOCK_OUT', occurredAt: atVienna(today, `${h}:30`) }),
        ]),
      ]
      await mockHr(page, events)
      let sent: Record<string, unknown> | null = null
      await page.route(/\/api\/hr\/attendance\/a-out\/cancel$/, async (route) => {
        sent = route.request().postDataJSON() as Record<string, unknown>
        for (const id of ['a-out', 'a-in']) {
          const i = events.findIndex((e) => e.id === id)
          events[i] = { ...events[i], voided: true, voidReason: String(sent.reason), voidedAt: new Date().toISOString() }
        }
        await route.fulfill(json({ state: 'CLOCKED_OUT', event: events[1] }))
      })
      await page.clock.setFixedTime(new Date(atVienna(today, '12:00')))
      await openClock(page)
      await page.getByLabel('Anwesenheitstag').fill(yesterday)

      await page.getByRole('button', { name: 'Stornieren' }).nth(1).click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await expect(dialog.getByLabel('Gehen 15:00 + Kommen 07:00 zusammen stornieren')).toBeChecked()
      await dialog.getByLabel('Grund').fill('Schicht falsch')
      if (w === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `attendance-cancel-shift-pair-option-de-${w}`)
      await dialog.getByRole('button', { name: 'Stornieren' }).click()

      await expect.poll(() => sent).toEqual({ reason: 'Schicht falsch', withPartner: true, partnerEventId: 'a-in' })
      await expect(page.getByTestId('attendance-voided')).toHaveCount(2)
      await expect(page.getByTestId('attendance-voided').first()).toContainText('Schicht falsch')
      await attach(page, testInfo, `attendance-cancel-shift-pair-done-de-${w}`)
      await page.getByLabel('Anwesenheitstag').fill(today)
      await expect(page.getByTestId('attendance-voided')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Stornieren' })).toHaveCount(6)
      await attach(page, testInfo, `attendance-cancel-shift-pair-following-kept-de-${w}`)
      expect(problems).toEqual([])
    })

    test('AUT-2399 WHEN an entry was already corrected THEN the dialog offers the new entry and opens it with its own values', async ({ page }, testInfo) => {
      const today = isoOffset(0)
      const events: Row[] = [
        row({ id: 'orig', type: 'CLOCK_IN', occurredAt: atVienna(today, '00:10') }),
        row({ id: 'repl', type: 'CLOCK_IN', source: 'CORRECTION', occurredAt: atVienna(today, '00:30'), correctsEventId: 'orig' }),
      ]
      await mockHr(page, events)
      await page.route(/\/api\/hr\/attendance\/orig\/correct$/, (route) =>
        route.fulfill(json({ statusCode: 409, code: 'ATTENDANCE_EVENT_ALREADY_CORRECTED', message: 'x', replacementEventId: 'repl' }, 409)),
      )
      await page.clock.setFixedTime(new Date(atVienna(today, '12:00')))
      await openClock(page)

      await page.getByRole('button', { name: 'Korrigieren' }).first().click()
      const dialog = page.getByTestId('attendance-entry-dialog')
      await expect(dialog.getByLabel('Uhrzeit')).toHaveValue('00:10')
      await dialog.getByLabel('Grund').fill('nochmal')
      await dialog.getByRole('button', { name: 'Korrigieren' }).click()
      await expect(dialog.getByRole('alert')).toContainText('bereits korrigiert')
      if (w === 375) await expectNoPageScroll(page)
      await attach(page, testInfo, `attendance-already-corrected-offer-de-${w}`)

      await dialog.getByRole('button', { name: 'Neuen Eintrag öffnen' }).click()
      await expect(dialog.getByLabel('Uhrzeit')).toHaveValue('00:30')
      await expect(dialog.getByRole('alert')).toHaveCount(0)
      await attach(page, testInfo, `attendance-already-corrected-replacement-open-de-${w}`)
    })

    if (viewport.width === 375) {
      test('AUT-3011 WHEN a person ended a shift over 12 h themselves THEN it is listed once as long shift', async ({ page }, testInfo) => {
        const problems = watchForErrors(page)
        const day = isoOffset(-1)
        const events: Row[] = [
          row({ id: 'in', type: 'CLOCK_IN', occurredAt: atVienna(day, '06:00'), needsReview: true }),
          row({ id: 'out', type: 'CLOCK_OUT', occurredAt: atVienna(day, '21:00'), needsReview: true }),
        ]
        await mockHr(page, events)
        await openClock(page)

        const review = page.getByTestId('auto-closed-review')
        await expect(review).toContainText('Schichten zum Prüfen (1)')
        await expect(review.getByRole('listitem')).toHaveCount(1)
        await expect(review).toContainText('Lange Schicht (15:00 h)')
        await expect(review).not.toContainText('Automatisch beendet')
        await attach(page, testInfo, `attendance-long-shift-open-task-de-${w}`)

        await review.getByRole('button', { name: 'Prüfen' }).click()
        await expect(page.getByTestId('attendance-needs-review')).toHaveCount(1)
        await expect(page.getByTestId('attendance-needs-review')).toHaveText('Lange Schicht (15:00 h)')
        await expect(page.getByText('Automatisch beendet')).toHaveCount(0)
        await expectNoPageScroll(page)
        await page.getByTestId('attendance-needs-review').scrollIntoViewIfNeeded()
        await attach(page, testInfo, `attendance-long-shift-entries-de-${w}`)
        expect(problems).toEqual([])
      })
    }

    if (viewport.width !== 375) {
      test('WHEN a shift was closed automatically THEN it is flagged and listed as open task, and a correction clears it', async ({ page }, testInfo) => {
        const problems = watchForErrors(page)
        const day = isoOffset(-1)
        const events: Row[] = [
          row({ id: 'in', type: 'CLOCK_IN', occurredAt: atVienna(day, '07:30') }),
          row({ id: 'auto', type: 'CLOCK_OUT', source: 'AUTO_SHIFT_CLOSE', occurredAt: atVienna(day, '23:59'), needsReview: true }),
        ]
        await mockHr(page, events)
        let sent: Record<string, unknown> | null = null
        await page.route(/\/api\/hr\/attendance\/auto\/correct$/, async (route) => {
          sent = route.request().postDataJSON() as Record<string, unknown>
          events[1] = { ...events[1], voided: true, voidReason: String(sent.reason), voidedAt: new Date().toISOString() }
          events.push(row({ id: 'fixed', type: 'CLOCK_OUT', source: 'CORRECTION', occurredAt: String(sent.occurredAt), note: String(sent.reason), correctsEventId: 'auto' }))
          await route.fulfill(json({ state: 'CLOCKED_OUT', event: events[2] }))
        })
        await openClock(page)
  
        const review = page.getByTestId('auto-closed-review')
        await expect(review).toContainText('Schichten zum Prüfen (1)')
        await attach(page, testInfo, `attendance-auto-closed-open-task-de-${w}`)
        await review.getByRole('button', { name: 'Prüfen' }).click()
        await expect(page.getByTestId('attendance-needs-review')).toHaveText('Automatisch beendet')
  
        await page.getByRole('button', { name: 'Korrigieren' }).last().click()
        const dialog = page.getByTestId('attendance-entry-dialog')
        await expect(dialog.getByLabel('Uhrzeit')).toHaveValue('23:59')
        await dialog.getByLabel('Uhrzeit').fill('16:30')
        await expect(dialog.getByTestId('attendance-entry-auto-close-labor')).toHaveText('Auftragszeit, die automatisch mit beendet wurde, endet dann auch um 16:30.')
        await attach(page, testInfo, `attendance-auto-close-labor-hint-de-${w}`)
        await dialog.getByLabel('Grund').fill('Gegangen um 16:30')
        await dialog.getByRole('button', { name: 'Korrigieren' }).click()
  
        await expect.poll(() => sent).not.toBeNull()
        expect((sent as unknown as Record<string, unknown>).occurredAt).toBe(atVienna(day, '16:30'))
        await expect(review).toHaveCount(0)
        await expect(page.getByText('Korrektur', { exact: true })).toBeVisible()
        await attach(page, testInfo, `attendance-auto-closed-corrected-de-${w}`)
        expect(problems).toEqual([])
      })
    }

    if (viewport.width === 375) {
      test('AUT-3012 WHEN the manager taps "Stimmt so" THEN the shift leaves the review list, also after a reload', async ({ page }, testInfo) => {
        const problems = watchForErrors(page)
        const day = isoOffset(-1)
        const events: Row[] = [
          row({ id: 'in', type: 'CLOCK_IN', occurredAt: atVienna(day, '07:30') }),
          row({ id: 'auto', type: 'CLOCK_OUT', source: 'AUTO_SHIFT_CLOSE', occurredAt: atVienna(day, '23:59'), needsReview: true }),
        ]
        await mockHr(page, events)
        await page.route(/\/api\/hr\/attendance\/auto\/confirm-review$/, async (route) => {
          events[1] = { ...events[1], needsReview: false }
          await route.fulfill(json({ state: 'CLOCKED_OUT', event: events[1] }))
        })
        await openClock(page)

        const review = page.getByTestId('auto-closed-review')
        const confirm = review.getByRole('button', { name: 'Stimmt so' })
        await expect.poll(async () => (await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
        await expectNoPageScroll(page)
        await attach(page, testInfo, `attendance-review-confirm-offered-de-${w}`)
        await confirm.click()
        await expect(page.getByText('Schicht bestätigt')).toBeVisible()
        await expect(review).toHaveCount(0)

        await page.reload()
        await expect(page.getByRole('heading', { name: 'Team-Anwesenheit' })).toBeVisible()
        await expect(review).toHaveCount(0)
        await attach(page, testInfo, `attendance-review-confirmed-after-reload-de-${w}`)
        expect(problems).toEqual([])
      })
    }

    if (viewport.width !== 375) {
      test('AUT-1379 WHEN another employee is selected THEN one history names them and the own timeline is gone', async ({ page }, testInfo) => {
        const problems = watchForErrors(page)
        const lukasId = '22222222-2222-4222-8222-222222222222'
        const events = [row({ id: 'lukas-in', employeeId: lukasId, type: 'CLOCK_IN', occurredAt: atVienna(isoOffset(0), '06:00') })]
        let punchBody: Record<string, unknown> | null = null
        await mockHr(page, events, {
          onPunch: (body) => {
            punchBody = body
            const created = row({ id: 'lukas-pause', employeeId: String(body.employeeId), type: String(body.type), source: 'MANAGER', occurredAt: new Date().toISOString(), note: 'Pause Lukas' })
            events.push(created)
            return { status: 201, body: { state: 'PAUSED', event: created } }
          },
        })
        await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
          route.fulfill(json({ data: [
            { id: EMPLOYEE_ID, name: 'Werkstattleiter', role: 'MECHANIC', isActive: true },
            { id: lukasId, name: 'Lukas Hofer', role: 'MECHANIC', isActive: true },
          ], meta: { total: 2, page: 1, limit: 100, pageCount: 1 } })),
        )
        await page.route(new RegExp(`/api/hr/attendance/${lukasId}/clock`), (route) =>
          route.fulfill(json({ timezone: ZONE, state: punchBody ? 'PAUSED' : 'CLOCKED_IN', lastEvent: null, todayEvents: [] })),
        )
        await openClock(page)
        await expect(page.getByRole('heading', { name: 'Heutiger Verlauf' })).toHaveCount(0)
  
        await page.getByLabel('Mitarbeiter').selectOption(lukasId)
        await expect(page.getByTestId('attendance-employee-heading')).toHaveText('Verlauf – Lukas Hofer')
        await expect(page.getByRole('heading', { name: 'Heutiger Verlauf' })).toHaveCount(0)
        await attach(page, testInfo, `attendance-selected-employee-heading-de-${w}`)
  
        await page.getByRole('button', { name: 'Pause', exact: true }).click()
        await expect.poll(() => punchBody).toMatchObject({ employeeId: lukasId })
        await expect(page.getByTestId('attendance-employee-heading')).toHaveText('Verlauf – Lukas Hofer')
        await expect(page.getByText('Pause Lukas')).toBeVisible()
        await page.getByText('Pause Lukas').scrollIntoViewIfNeeded()
        await expect(page.getByRole('heading', { name: 'Heutiger Verlauf' })).toHaveCount(0)
        await attach(page, testInfo, `attendance-selected-employee-after-punch-de-${w}`)
        expect(problems).toEqual([])
      })
    }
  })
}

test.describe('Zeiterfassung: forgotten break (AUT-3006)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('AUT-3006 WHEN the manager follows the missing-break hint and enters 12:00 to 12:30 once THEN one request saves both and the day shows 8:30 h work and 0:30 h break', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const day = isoOffset(-1)
    const events = shiftRows(day)
    const sent: unknown[] = []
    await mockHr(page, events)
    await mockShiftTotals(page, events)
    await page.route(/\/api\/hr\/attendance\/break/, (route) => {
      const body = route.request().postDataJSON() as { startAt: string; endAt: string; note: string }
      sent.push(body)
      events.push(
        row({ id: 'pause', type: 'PAUSE', source: 'MANAGER', occurredAt: body.startAt, note: body.note }),
        row({ id: 'back', type: 'CLOCK_IN', source: 'MANAGER', occurredAt: body.endAt, note: body.note }),
      )
      return route.fulfill(json({ state: 'CLOCKED_OUT', event: events[events.length - 1] }, 201))
    })
    await openClockOn(page, day)
    await expect(page.getByTestId('summary-work')).toContainText('9:00 h')
    await expect(page.getByTestId('summary-pause')).toContainText('0:00 h')
    await page.getByTestId('summary-add-break').click()
    const dialog = page.getByTestId('attendance-entry-dialog')
    await expect(dialog.getByLabel('Art')).toHaveValue('PAUSE')
    await dialog.getByLabel('Von').fill('12:00')
    await dialog.getByLabel('Bis').fill('12:30')
    await dialog.getByLabel('Notiz').fill('Mittag vergessen')
    await expectNoPageScroll(page)
    await attach(page, testInfo, `attendance-break-dialog-de-375`)
    await dialog.getByRole('button', { name: 'Nachtragen' }).click()

    await expect(dialog).toBeHidden()
    expect(sent).toEqual([{ employeeId: EMPLOYEE_ID, startAt: atVienna(day, '12:00'), endAt: atVienna(day, '12:30'), note: 'Mittag vergessen' }])
    await expect(page.getByTestId('summary-work')).toContainText('8:30 h')
    await expect(page.getByTestId('summary-pause')).toContainText('0:30 h')
    await expect(page.getByTestId('summary-break-missing')).toHaveCount(0)
    await page.getByTestId('summary-work').scrollIntoViewIfNeeded()
    await attach(page, testInfo, `attendance-break-totals-after-de-375`)
    expect(problems).toEqual([])
  })

  test('AUT-3006 WHEN the manager adds a shift with a break THEN one request carries the break', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const day = isoOffset(-1)
    const sent: unknown[] = []
    await mockHr(page, [])
    await page.route(/\/api\/hr\/attendance\/shift/, (route) => {
      sent.push(route.request().postDataJSON())
      return route.fulfill(json({ state: 'CLOCKED_OUT', event: row({ id: 'out', type: 'CLOCK_OUT', occurredAt: atVienna(day, '16:20') }) }, 201))
    })
    await openClockOn(page, day)

    await page.getByTestId('attendance-add-shift').click()
    const dialog = page.getByTestId('attendance-entry-dialog')
    await dialog.getByLabel('Kommen').fill('07:20')
    await dialog.getByLabel('Gehen').fill('16:20')
    await dialog.getByLabel('Pause von').fill('12:00')
    await dialog.getByLabel('Pause bis').fill('12:30')
    await dialog.getByLabel('Notiz').fill('Schicht vergessen')
    await expectNoPageScroll(page)
    await attach(page, testInfo, `attendance-shift-break-dialog-de-375`)
    await dialog.getByRole('button', { name: 'Nachtragen' }).click()

    await expect(dialog).toBeHidden()
    expect(sent).toEqual([
      {
        employeeId: EMPLOYEE_ID,
        clockInAt: atVienna(day, '07:20'),
        clockOutAt: atVienna(day, '16:20'),
        note: 'Schicht vergessen',
        breaks: [{ startAt: atVienna(day, '12:00'), endAt: atVienna(day, '12:30') }],
      },
    ])
    expect(problems).toEqual([])
  })
})

/** AUT-3022: the admin books a mechanic's request from the review list (the request itself: mechanic-queue.spec.ts). */
test.describe('Correction requests at 375px (AUT-3022)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  const yesterday = () => isoOffset(-1)
  const forgottenBreak = () => ({
    id: '22222222-2222-4222-8222-222222222222',
    employeeId: EMPLOYEE_ID,
    employeeName: 'Max Muster',
    eventId: null,
    type: 'PAUSE',
    previousOccurredAt: null,
    occurredAt: atVienna(yesterday(), '12:00'),
    endsAt: atVienna(yesterday(), '12:30'),
    reason: 'Pause vergessen',
    status: 'PENDING',
    decisionNote: null,
    createdAt: atVienna(yesterday(), '16:00'),
  })

  test('WHEN the admin takes over an open request THEN it is booked with one click and leaves the review list', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const pending = [forgottenBreak()]
    let approved = false
    await mockHr(page, [])
    await page.route(/\/api\/hr\/attendance-requests$/, (route) => route.fulfill(json(pending)))
    await page.route(/\/api\/hr\/attendance-requests\/[^/]+\/approve$/, (route) => {
      approved = true
      return route.fulfill(json({ ...pending.pop(), status: 'APPROVED' }))
    })
    await openClock(page)

    const review = page.getByTestId('attendance-request-review')
    await expect(review).toContainText('Max Muster')
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'attendance-request-review-de-375')
    await review.getByRole('button', { name: 'Übernehmen' }).click()

    await expect(page.getByText('Korrektur übernommen')).toBeVisible()
    await expect(review).toHaveCount(0)
    expect(approved).toBe(true)
    await attach(page, testInfo, 'attendance-request-approved-de-375')
    expect(problems).toEqual([])
  })
})
