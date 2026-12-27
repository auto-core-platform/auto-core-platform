import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { formatLocalDateInZone } from '../src/lib/format/timezone'

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

/** Shell background calls that have no backend in the mocked e2e run. */
async function mockShellCalls(page: Page) {
  // The phone punch sheet names the person (AUT-3023).
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ employee: { name: 'Lukas Hofer' } }) }),
  )
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
}

/** Waits until the toast is fully faded in, so the screenshot shows a readable receipt. */
async function expectToastSettled(toast: Locator) {
  await expect(toast).toBeVisible()
  await expect(toast).toHaveAttribute('data-visible', 'true')
  await expect(toast).toHaveCSS('opacity', '1')
}

const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'

test.describe('Mechanic queue card navigation', () => {
  test('clicking a queue card with a real mouse navigates to the task detail page', { tag: ['@golden-workshop'] }, async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Mechanic')

    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              taskId: TASK_ID,
              taskTitle: 'QA Labor Test Task',
              taskStatus: 'NOT_STARTED',
              orderId: 'order-1',
              orderNumber: 'WO-2026-0004',
              reportedComplaint: null,
              vehicle: {
                id: 'v1',
                make: 'VW',
                model: 'Golf VII',
                year: 2018,
                plate: 'W-12345AB',
              },
              bay: null,
              sequence: 1,
              scheduledDate: null,
              partLines: [],
              updatedAt: '2026-08-27T10:00:00.000Z',
            },
          ],
        }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          taskId: TASK_ID,
          taskTitle: 'QA Labor Test Task',
          taskStatus: 'NOT_STARTED',
          mechanicNotes: '',
          orderId: 'order-1',
          orderNumber: 'WO-2026-0004',
          reportedComplaint: null,
          odometer: 80000,
          vehicle: {
            id: 'v1',
            make: 'VW',
            model: 'Golf VII',
            year: 2018,
            vin: 'VIN123',
            plate: 'W-12345AB',
          },
          bay: null,
          sequence: 1,
          scheduledDate: null,
          lineItems: [],
          createdAt: '2026-08-27T10:00:00.000Z',
          updatedAt: '2026-08-27T10:00:00.000Z',
        }),
      })
    })

    await corePage.navigate('/mechanic/queue')

    await expect(page.getByRole('heading', { name: DE_WORKSHOP.mechanic.queue.title })).toBeVisible()
    await expect(page.getByText('QA Labor Test Task')).toBeVisible()
    await expect(page.getByText('Aufgabe 1')).toBeVisible()
    await expect(page.getByText('WO-2026-0004')).toBeVisible()
    await expect(page.getByText('W-12345AB')).toBeVisible()

    const urlBefore = page.url()
    await page.getByRole('link', { name: /QA Labor Test Task/ }).click({ button: 'left' })

    await expect(async () => {
      expect(page.url()).not.toBe(urlBefore)
      expect(page.url()).toContain(`/mechanic/tasks/${TASK_ID}`)
    }).toPass({ timeout: 5000 })
  })

  for (const viewport of [
    { width: 768, height: 1024 },
    { width: 375, height: 812 },
  ]) {
  test(`queue card shows relative appointment time and ready-by time at ${viewport.width}px (AUT-1491)`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    // "Today 10:00" is derived from the browser's own clock and time zone, so labels match on any runner.
    const [start, end, today] = await page.evaluate(() => {
      const at = (hour: number) => {
        const d = new Date()
        d.setHours(hour, 0, 0, 0)
        return d
      }
      const now = new Date()
      const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      return [at(10).toISOString(), at(23).toISOString(), day]
    })
    const card = (taskId: string, orderNumber: string, start: string | null, end: string | null) => ({
      taskId,
      taskTitle: `Aufgabe ${orderNumber}`,
      taskStatus: 'NOT_STARTED',
      orderId: `order-${orderNumber}`,
      orderNumber,
      reportedComplaint: null,
      vehicle: { id: 'v1', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' },
      bay: null,
      sequence: 1,
      scheduledDate: today,
      orderScheduledStartAt: start,
      orderScheduledEndAt: end,
      partLines: [],
      updatedAt: '2026-08-27T10:00:00.000Z',
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            card('t-1', 'WO-2026-0004', start, end),
            card('t-2', 'WO-2026-0005', null, null),
          ],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
      }),
    )
    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

    const first = page.getByRole('link', { name: /WO-2026-0004/ })
    await expect(first.getByText('Heute 10:00')).toBeVisible()
    await expect(first.getByText('Fertig bis 23:00')).toBeVisible()
    await expect(page.getByText(/Geplant:/)).toHaveCount(0)
    await expect(page.getByRole('link', { name: /WO-2026-0005/ }).getByText('Heute', { exact: true })).toBeVisible()
    await testInfo.attach(`mechanic-queue-relative-time-de-${viewport.width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
  }

  test('WHEN the promised end of today has passed THEN the card shows "Fertig bis … – überfällig" (AUT-2416)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    // End = one hour ago, clamped to today's midnight so the test stays on "today" right after 00:00.
    const [start, end, today] = await page.evaluate(() => {
      const now = new Date()
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 1)
      const endAt = new Date(Math.max(now.getTime() - 3_600_000, midnight.getTime()))
      const startAt = new Date(Math.max(endAt.getTime() - 3_600_000, midnight.getTime() - 1000))
      const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      return [startAt.toISOString(), endAt.toISOString(), day]
    })
    const item = {
      taskId: 't-late',
      taskTitle: 'Aufgabe WO-2026-0007',
      taskStatus: 'NOT_STARTED',
      orderId: 'order-WO-2026-0007',
      orderNumber: 'WO-2026-0007',
      reportedComplaint: null,
      vehicle: { id: 'v1', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' },
      bay: null,
      sequence: 1,
      scheduledDate: today,
      orderScheduledStartAt: start,
      orderScheduledEndAt: end,
      partLines: [],
      updatedAt: '2026-08-27T10:00:00.000Z',
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [item] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
      }),
    )
    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

    const overdue = page.getByRole('link', { name: /WO-2026-0007/ }).getByText(/^Fertig bis \d{2}:\d{2} – überfällig$/)
    await expect(overdue).toBeVisible()
    await expect(overdue).toHaveClass(/text-destructive/)
    await testInfo.attach('mechanic-queue-ready-by-overdue-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('WHEN a mechanic opens "Geplant" and "Heute erledigt" THEN the planned order and the booked time show (AUT-3205)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    const today = formatLocalDateInZone(new Date(), 'Europe/Vienna')
    const vehicle = { id: 'v1', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' }
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill({
        json: {
          data: [],
          planned: [
            {
              orderId: 'order-9',
              orderNumber: 'WO-2026-0009',
              vehicle,
              bay: { id: 'bay-1', name: 'Bühne 1' },
              day: today,
              isToday: true,
              startAt: null,
              carArrived: false,
              taskTitles: ['Service', 'Bremsen prüfen'],
            },
          ],
          doneToday: [
            { taskId: 'done-1', taskTitle: 'Reifenwechsel', orderNumber: 'WO-2026-0008', vehicle, bookedMinutes: 80 },
          ],
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill({ json: { state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] } }),
    )
    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

    const planned = page.locator('summary', { hasText: 'Geplant (1)' })
    const done = page.locator('summary', { hasText: 'Heute erledigt (1)' })
    await expect(page.getByText('Auto noch nicht da')).toBeHidden()
    await planned.click()
    await done.click()

    await expect(page.getByText('Auto noch nicht da')).toBeVisible()
    await expect(page.getByText('1:20 h')).toBeVisible()
    await testInfo.attach('mechanic-queue-planned-done-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 820, height: 1180 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
  ]) {
    test(`queue card keeps title, order number and plate readable at ${viewport.width}px (AUT-3192)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const problems = watchForErrors(page)
      await mockShellCalls(page)
      // Bay, "today" schedule and ready-by together are what squeezed the title; times come from the browser clock.
      const [start, end, today] = await page.evaluate(() => {
        const at = (hour: number) => {
          const d = new Date()
          d.setHours(hour, 0, 0, 0)
          return d
        }
        const now = new Date()
        const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
        return [at(10).toISOString(), at(23).toISOString(), day]
      })
      const titles = [
        'Ölservice nach Herstellervorgabe',
        'Klimaanlage prüfen und befüllen',
        'Bremsscheiben und Bremsbeläge an der Vorderachse erneuern', // 57 characters
        'Zahnriemen, Wasserpumpe und Spannrolle prüfen und erneuern.', // 60 characters
      ]
      const data = titles.map((taskTitle, index) => ({
        taskId: `t-${index}`,
        taskTitle,
        taskStatus: 'NOT_STARTED',
        orderId: `order-${index}`,
        orderNumber: `WO-2026-006${index}`,
        reportedComplaint: null,
        vehicle: { id: 'v1', make: 'Volkswagen', model: 'Golf VII Variant', year: 2018, plate: 'W-12345AB' },
        bay: { id: 'bay-1', name: 'Hebebühne 1' },
        sequence: index + 1,
        scheduledDate: today,
        orderScheduledStartAt: start,
        orderScheduledEndAt: end,
        partLines: [],
        updatedAt: '2026-08-27T10:00:00.000Z',
      }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
        }),
      )
      await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

      for (const [index, title] of titles.entries()) {
        const card = page.getByRole('link', { name: new RegExp(`WO-2026-006${index}`) })
        const heading = card.getByRole('heading', { name: title })
        await expect(heading).toBeVisible()
        if (viewport.width >= 768 && viewport.width <= 1024) {
          // Neither cut off horizontally (ellipsis) nor vertically (line clamp).
          expect(
            await heading.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
          ).toBe(true)
        }
        for (const text of [`WO-2026-006${index}`, 'W-12345AB']) {
          const lines = await card
            .getByText(text, { exact: true })
            .evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
          expect(lines).toBe(1)
        }
      }

      const first = page.getByRole('link', { name: /WO-2026-0060/ })
      const headingBox = (await first.getByRole('heading').boundingBox())!
      const bayBox = (await first.getByText('Hebebühne 1').boundingBox())!
      const orderBox = (await first.getByText('WO-2026-0060', { exact: true }).boundingBox())!
      if (viewport.width > 1024) {
        expect(bayBox.x).toBeGreaterThan(headingBox.x + headingBox.width)
      } else {
        expect(bayBox.y).toBeGreaterThan(orderBox.y + orderBox.height - 1)
      }
      await testInfo.attach(`mechanic-queue-readable-titles-de-${viewport.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })
  }

  test('Gehen with running task time: queue shows no running task afterwards (AUT-1478)', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    let punched = false
    const item = (status: string) => ({
      taskId: TASK_ID,
      taskTitle: 'Batterie testen',
      taskStatus: status,
      orderId: 'order-1',
      orderNumber: 'WO-2026-0009',
      reportedComplaint: null,
      vehicle: { id: 'v1', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' },
      bay: null,
      sequence: 1,
      scheduledDate: null,
      partLines: [],
      updatedAt: '2026-08-27T10:00:00.000Z',
    })
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill(json({ data: [item(punched ? 'PAUSED' : 'IN_PROGRESS')] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), async (route) => {
      if (route.request().method() === 'POST') {
        punched = true
        await route.fulfill(json({ state: 'CLOCKED_OUT', event: { id: 'evt-1', type: 'CLOCK_OUT', occurredAt: '2026-08-27T10:02:00.000Z' }, pausedTasks: [{ id: TASK_ID, title: 'Batterie testen' }] }))
        return
      }
      await route.fulfill(
        json({
          state: punched ? 'CLOCKED_OUT' : 'CLOCKED_IN',
          timezone: 'Europe/Vienna',
          lastEvent: null,
          todayEvents: [],
        }),
      )
    })

    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
    await expect(page.getByRole('heading', { name: 'Batterie testen' })).toBeVisible()
    await expect(page.getByText('In Bearbeitung')).toBeVisible()

    await page.getByRole('button', { name: 'Gehen' }).click()

    await expect(page.getByRole('heading', { name: 'Batterie testen' })).toBeVisible()
    await expect(page.getByText('In Bearbeitung')).toHaveCount(0)
    // AUT-1381: receipt with the punch time (12:02 Vienna) and a polite live region for the badge.
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Ausgestempelt um 12:02 · Aufgabe Batterie testen pausiert' })
    await expectToastSettled(toast)
    await expect(page.getByRole('status').filter({ hasText: 'Ausgestempelt' })).toHaveCount(1)
    await testInfo.attach('mechanic-queue-punch-confirmation-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await testInfo.attach('mechanic-queue-after-gehen-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('Kommen after Gehen keeps the paused task paused, no auto-resume (AUT-2319)', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.url().includes('/api/mechanic/')) writes.push(request.url())
    })
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              taskId: TASK_ID,
              taskTitle: 'Batterie testen',
              taskStatus: 'PAUSED',
              orderId: 'order-1',
              orderNumber: 'WO-2026-0009',
              reportedComplaint: null,
              vehicle: { id: 'v1', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' },
              bay: null,
              sequence: 1,
              scheduledDate: null,
              partLines: [],
              updatedAt: '2026-08-27T10:00:00.000Z',
            },
          ],
        }),
      ),
    )
    let clockedIn = false
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), async (route) => {
      if (route.request().method() === 'POST') {
        clockedIn = true
        await route.fulfill(json({ state: 'CLOCKED_IN', event: { id: 'evt-2', type: 'CLOCK_IN', occurredAt: '2026-08-27T10:30:00.000Z' } }))
        return
      }
      await route.fulfill(json({ state: clockedIn ? 'CLOCKED_IN' : 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }))
    })

    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
    await page.getByRole('button', { name: 'Kommen' }).click()

    await expectToastSettled(page.locator('[data-sonner-toast]').filter({ hasText: 'Eingestempelt um 12:30' }))
    await expect(page.getByText('Batterie testen')).toBeVisible()
    await expect(page.getByText('Pausiert').first()).toBeVisible()
    await expect(page.getByText('Läuft seit')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Fortsetzen' })).toBeVisible()
    expect(writes).toEqual([])
    await testInfo.attach('mechanic-queue-after-kommen-still-paused-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  for (const [state, label, slug] of [
    ['PAUSED', 'Pause beenden', 'paused'],
    ['AT_DOCTOR', 'Zurück vom Arzt', 'doctor'],
  ] as const) {
    test(`WHEN the mechanic is ${state} THEN queue and phone punch sheet show "${label}" as primary (AUT-1386)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      const problems = watchForErrors(page)
      await mockShellCalls(page)
      const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
        route.fulfill(json({ state, timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
      )

      await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
      const queueResume = page.getByRole('button', { name: label })
      await expect(queueResume).toBeEnabled()
      await expect(queueResume).toHaveClass(/bg-primary/)
      await testInfo.attach(`mechanic-queue-${slug}-resume-label-de-1280`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.setViewportSize({ width: 375, height: 812 })
      await page.getByRole('navigation').getByRole('button', { name: 'Stempeln' }).click()
      const resume = page.getByRole('dialog').getByRole('button', { name: label })
      await expect(resume).toBeEnabled()
      await expect(resume).toHaveClass(/bg-primary/)
      await expect(page.getByRole('dialog').getByRole('button', { name: 'Kommen', exact: true })).toHaveCount(0)
      await testInfo.attach(`phone-punch-sheet-${slug}-resume-label-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })
  }

  test('WHEN a TECH opens the punch sheet on a tablet and taps "Meine Zeiten" THEN the own days and month total show (AUT-3021)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'TECH'))
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    const summary = { workMinutes: 432, pauseMinutes: 30, doctorMinutes: 0, runningSince: null, breakMissing: false }
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [], summary })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
      route.fulfill(json({ employee: { id: 'emp-1', name: 'Lukas Hofer', role: 'MECHANIC' }, clockState: 'CLOCKED_OUT', timezone: 'Europe/Vienna' })),
    )
    // Day and times come from the requested range, so the test holds on any date.
    const firstOfRange = (url: string) => new URL(url).searchParams.get('from') ?? ''
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/attendance/events'), (route) => {
      const day = firstOfRange(route.request().url())
      const event = (type: string, time: string) => ({ id: type, employeeId: 'emp-1', type, source: 'SELF', occurredAt: `${day}T${time}:00.000Z`, voided: false, needsReview: false })
      return route.fulfill(json([event('CLOCK_IN', '06:00'), event('CLOCK_OUT', '14:30')]))
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/attendance/day-totals'), (route) =>
      route.fulfill(json([{ employeeId: 'emp-1', day: firstOfRange(route.request().url()), workMinutes: 480, pauseMinutes: 30, doctorMinutes: 0, incomplete: false, shifts: [{ startAt: `${firstOfRange(route.request().url())}T06:00:00.000Z`, endAt: `${firstOfRange(route.request().url())}T14:30:00.000Z`, workMinutes: 480, pauseMinutes: 30, doctorMinutes: 0, running: false }] }])),
    )

    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
    await page.getByRole('navigation').getByRole('button', { name: 'Stempeln' }).click()
    await expect(page.getByTestId('punch-today')).toHaveText('Heute 7:12 h · Pause 0:30 h')
    await page.getByRole('dialog').getByRole('link', { name: 'Meine Zeiten' }).click()

    await expect(page).toHaveURL(/\/mechanic\/times$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: 'Meine Zeiten' })).toBeVisible()
    await expect(page.getByTestId('my-month-work')).toContainText('8:00 h')
    await expect(page.getByTestId(/^my-day-/)).toContainText('8:00 h')
    await testInfo.attach('mechanic-my-times-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN a mechanic asks for a forgotten break in the punch sheet THEN the request is sent and listed as open (AUT-3022)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
    )
    // Yesterday from the real clock: a fixed date would turn into "in the future" or out of range.
    const yesterday = formatLocalDateInZone(new Date(Date.now() - 86_400_000), 'Europe/Vienna')
    const mine: Record<string, unknown>[] = []
    let sent: Record<string, unknown> | null = null
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/attendance-requests'), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill(json(mine))
      sent = route.request().postDataJSON() as Record<string, unknown>
      const created = {
        id: 'req-1', employeeId: 'emp-1', employeeName: 'Max Muster', eventId: null, type: 'PAUSE', previousOccurredAt: null,
        occurredAt: sent.occurredAt, endsAt: sent.endsAt, reason: sent.reason, status: 'PENDING', decisionNote: null, createdAt: sent.occurredAt,
      }
      mine.push(created)
      return route.fulfill(json(created, 201))
    })

    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
    await page.getByRole('navigation').getByRole('button', { name: 'Stempeln' }).click()
    await page.getByRole('button', { name: 'Korrektur beantragen' }).click()
    const dialog = page.getByTestId('attendance-request-dialog')
    await dialog.getByLabel('Datum').fill(yesterday)
    await dialog.getByLabel('Von').fill('12:00')
    await dialog.getByLabel('Bis').fill('12:30')
    await dialog.getByLabel('Grund').fill('Pause vergessen')
    await testInfo.attach('attendance-request-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: 'Antrag senden' }).click()

    await expect(dialog).toBeHidden()
    expect(sent).toMatchObject({ type: 'PAUSE', reason: 'Pause vergessen' })
    // Scoped to the sheet: the wide-screen queue head holds the same section, hidden at this width.
    await expect(page.getByRole('dialog').getByTestId('my-attendance-requests')).toContainText('Offen')
    await testInfo.attach('attendance-request-open-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('Phone punch sheet confirms the punch with the time at 375px (AUT-1381)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill(
          json({ state: 'CLOCKED_IN', event: { id: 'evt-2', type: 'CLOCK_IN', occurredAt: '2026-08-27T05:12:00.000Z' } }),
        )
        return
      }
      await route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }))
    })

    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
    await page.getByRole('navigation').getByRole('button', { name: 'Stempeln' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Kommen' }).click()

    await expectToastSettled(page.locator('[data-sonner-toast]').filter({ hasText: 'Eingestempelt um 07:12' }))
    await testInfo.attach('phone-punch-sheet-confirmation-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
  ]) {
    test(`queue card shows parts readiness at ${viewport.width}px (AUT-1490)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const problems = watchForErrors(page)
      await mockShellCalls(page)
      const task = (id: string, title: string, partLines: unknown[]) => ({
        taskId: id,
        taskTitle: title,
        taskStatus: 'NOT_STARTED',
        orderId: 'order-1',
        orderNumber: 'WO-2026-0004',
        reportedComplaint: null,
        vehicle: { id: 'v1', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' },
        bay: null,
        sequence: 1,
        scheduledDate: null,
        partLines,
        updatedAt: '2026-08-27T10:00:00.000Z',
      })
      const line = (id: string, status: string | null) => ({
        id,
        description: 'Brake Pads',
        qty: 2,
        partExecutionStatus: status,
        blocksCompletion: status === 'PENDING_PICK',
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              task('t1', 'Bremsbeläge vorne erneuern', [line('l1', 'PENDING_PICK'), line('l2', 'STAGED')]),
              task('t2', 'Ölwechsel', [line('l3', 'STAGED')]),
              task('t3', 'Scheiben tauschen', []),
            ],
          }),
        }),
      )

      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
        }),
      )

      await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

      await expect(page.getByText('1 Teil offen')).toBeVisible()
      await expect(page.getByText('Teile bereit')).toBeVisible()
      await expect(page.getByText('Keine Teile')).toBeVisible()
      await testInfo.attach(`mechanic-queue-parts-readiness-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })
  }

  test('queue card ignores status-less free-text parts but counts requested ones (AUT-2317)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    const task = (id: string, title: string, partLines: unknown[]) => ({
      taskId: id,
      taskTitle: title,
      taskStatus: 'NOT_STARTED',
      orderId: 'order-1',
      orderNumber: 'WO-2026-0052',
      reportedComplaint: null,
      vehicle: { id: 'v1', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' },
      bay: null,
      sequence: 1,
      scheduledDate: null,
      partLines,
      updatedAt: '2026-08-27T10:00:00.000Z',
    })
    const filter = { id: 'l1', description: 'Ölfilter', qty: 1, partExecutionStatus: 'STAGED', blocksCompletion: true }
    const oil = { id: 'l2', description: 'Motoröl 5W-30, 4,5 l', qty: 1, partExecutionStatus: null, blocksCompletion: false }
    const wiper = { id: 'l3', description: 'Wischer', qty: 1, partExecutionStatus: 'REQUESTED', blocksCompletion: true }
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [task('t1', 'Ölservice nach Herstellervorgabe', [filter, oil]), task('t2', 'Wischer tauschen', [oil, wiper])],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
      }),
    )

    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

    await expect(page.getByText('Teile bereit')).toHaveCount(1)
    await expect(page.getByText('1 Teil offen')).toHaveCount(1)
    await testInfo.attach('mechanic-queue-free-text-part-ready-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
  test('three part lines, one blocking: card says "1 Teil offen" and ignores the rest (AUT-2611)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    const line = (id: string, partExecutionStatus: string | null, blocksCompletion: boolean) => ({
      id,
      description: `Teil ${id}`,
      qty: 1,
      partExecutionStatus,
      blocksCompletion,
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              taskId: 't1',
              taskTitle: 'Bremsen prüfen',
              taskStatus: 'NOT_STARTED',
              orderId: 'order-1',
              orderNumber: 'WO-2026-0086',
              reportedComplaint: null,
              vehicle: { id: 'v1', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' },
              bay: null,
              sequence: 1,
              scheduledDate: null,
              partLines: [line('l1', 'PENDING_PICK', true), line('l2', null, false), line('l3', 'STAGED', false)],
              updatedAt: '2026-08-27T10:00:00.000Z',
            },
          ],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
      }),
    )

    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

    await expect(page.getByText('1 Teil offen', { exact: true })).toHaveCount(1)
    await expect(page.getByText(/\d+ Teile offen/)).toHaveCount(0)
    await testInfo.attach('mechanic-queue-one-part-open-of-three-de-390', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
  ]) {
    test(`WHEN searching several words THEN the queue finds the matching task at ${viewport.width}px (AUT-2320)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await mockShellCalls(page)
      const problems = watchForErrors(page)
      const task = (id: string, title: string, make: string, model: string, plate: string, order: string) => ({
        taskId: id,
        taskTitle: title,
        taskStatus: 'NOT_STARTED',
        orderId: `o-${id}`,
        orderNumber: order,
        reportedComplaint: null,
        vehicle: { id: `v-${id}`, make, model, year: 2019, plate },
        bay: null,
        sequence: 1,
        scheduledDate: null,
        hasOpenLaborEntry: false,
        laborStartedAt: null,
        partLines: [],
        updatedAt: '2026-08-27T10:00:00.000Z',
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              task('t1', 'Bremsbeläge vorne erneuern', 'Audi', 'A4', 'W-7741UA', 'WO-2026-0042'),
              task('t2', 'Klimaservice', 'Renault', 'Clio', 'W-57A', 'WO-2026-0051'),
            ],
          }),
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
        }),
      )
      await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
      const search = page.getByRole('searchbox')
      const brake = page.getByText('Bremsbeläge vorne erneuern')
      const climate = page.getByText('Klimaservice')
      const cases: [string, string, boolean, boolean][] = [
        ['Audi Bremse', 'audi-bremse', true, false],
        ['Clio Klima', 'clio-klima', false, true],
        ['0051 57a', '0051-57a', false, true],
        ['W 7741 UA', 'plate-spaced', true, false],
        ['Audi Klima', 'no-results', false, false],
      ]
      for (const [query, name, showsBrake, showsClimate] of cases) {
        await search.fill(query)
        await expect(brake).toHaveCount(showsBrake ? 1 : 0)
        await expect(climate).toHaveCount(showsClimate ? 1 : 0)
        await testInfo.attach(`mechanic-queue-search-${name}-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }
      expect(problems).toEqual([])
    })
  }
  test('WHEN tasks come from two sites THEN card and task name the site, active site first (AUT-3193)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockShellCalls(page)
    const problems = watchForErrors(page)
    const task = (id: string, title: string, siteName: string) => ({
      taskId: id,
      taskTitle: title,
      taskStatus: 'NOT_STARTED',
      orderId: `order-${id}`,
      orderNumber: `WO-2026-00${id.length}4`,
      siteName,
      reportedComplaint: null,
      vehicle: { id: `v-${id}`, make: 'Skoda', model: 'Octavia IV RS', year: 2021, plate: 'S-SKODA1' },
      bay: null,
      sequence: 1,
      scheduledDate: null,
      hasOpenLaborEntry: false,
      laborStartedAt: null,
      partLines: [],
      updatedAt: '2026-08-27T10:00:00.000Z',
    })
    const graz = task('graz', 'Bremsen prüfen', 'Graz')
    // The API sends the active site's tasks first.
    const data = [task('wien', 'Klimaservice', 'Wien'), graz]
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v-graz/notices'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/tasks/graz'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...graz,
          mechanicNotes: '',
          odometer: 80000,
          lineItems: [],
          createdAt: '2026-08-27T10:00:00.000Z',
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
      }),
    )

    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

    const cards = page.getByRole('link', { name: /Standort:/ })
    await expect(cards).toHaveCount(2)
    await expect(cards.first()).toContainText('Standort: Wien')
    await expect(cards.last()).toContainText('Standort: Graz')
    await testInfo.attach('mechanic-queue-two-sites-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await cards.last().click()

    await expect(page.getByRole('heading', { name: 'Bremsen prüfen' })).toBeVisible()
    await expect(page.getByText('Standort: Graz')).toBeVisible()
    await testInfo.attach('mechanic-task-site-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
})
