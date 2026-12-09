import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'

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
  test('clicking a queue card with a real mouse navigates to the task detail page', async ({ page }) => {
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
      return [at(10).toISOString(), at(16).toISOString(), day]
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
    await expect(first.getByText('Fertig bis 16:00')).toBeVisible()
    await expect(page.getByText(/Geplant:/)).toHaveCount(0)
    await expect(page.getByRole('link', { name: /WO-2026-0005/ }).getByText('Heute', { exact: true })).toBeVisible()
    await testInfo.attach(`mechanic-queue-relative-time-de-${viewport.width}`, {
      body: await page.screenshot(),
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
        await route.fulfill(json({ state: 'CLOCKED_OUT', event: { id: 'evt-1', type: 'CLOCK_OUT', occurredAt: '2026-08-27T10:02:00.000Z' } }))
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
    await expect(page.getByText('Batterie testen')).toBeVisible()
    await expect(page.getByText('In Bearbeitung')).toBeVisible()

    await page.getByRole('button', { name: 'Gehen' }).click()

    await expect(page.getByText('Batterie testen')).toBeVisible()
    await expect(page.getByText('In Bearbeitung')).toHaveCount(0)
    // AUT-1381: receipt with the punch time (12:02 Vienna) and a polite live region for the badge.
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Ausgestempelt um 12:02' })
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

  test('running task on top with start time, same-order tasks grouped (AUT-1489)', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    const task = (id: string, title: string, order: string, sequence: number, extra: Record<string, unknown> = {}) => ({
      taskId: id,
      taskTitle: title,
      taskStatus: 'NOT_STARTED',
      orderId: order,
      orderNumber: order,
      reportedComplaint: null,
      vehicle: { id: `v-${order}`, make: 'Audi', model: 'A4', year: 2020, plate: `W-${order}` },
      bay: null,
      sequence,
      scheduledDate: null,
      hasOpenLaborEntry: false,
      laborStartedAt: null,
      partLines: [],
      updatedAt: '2026-08-27T10:00:00.000Z',
      ...extra,
    })
    // API order: running first, then grouped by order (as the backend sorts).
    const data = [
      task('t-brakes', 'Bremsen', 'WO-0003', 1, {
        taskStatus: 'IN_PROGRESS',
        hasOpenLaborEntry: true,
        laborStartedAt: '2026-08-27T06:12:00.000Z',
      }),
      task('t-57a', 'Pickerl §57a', 'WO-0003', 2),
      task('t-klima', 'Klima', 'WO-0004', 1, { taskStatus: 'IN_PROGRESS' }),
      task('t-oel', 'Ölservice', 'WO-0009', 1),
    ]
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
      }),
    )

    for (const [width, height] of [[768, 1024], [375, 812]]) {
      await page.setViewportSize({ width, height })
      await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

      await expect(page.getByRole('heading', { name: 'Läuft gerade' })).toBeVisible()
      await expect(page.getByText('Läuft seit 08:12')).toBeVisible()
      await expect(page.getByText('Unterbrochen')).toHaveCount(1)
      const titles = await page.locator('h2:not(#mechanic-queue-running)').allTextContents()
      expect(titles).toEqual(['Bremsen', 'Pickerl §57a', 'Klima', 'Ölservice'])
      await testInfo.attach(`mechanic-queue-running-on-top-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    }
    expect(problems).toEqual([])
  })

  test('search finds the plate with spaces, hyphens and lowercase (AUT-1497)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const problems = watchForErrors(page)
    await mockShellCalls(page)
    const corePage = new AutoCorePage(page, 'Mechanic')
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }),
      }),
    )
    const item = (taskId: string, plate: string, make: string, orderNumber: string) => ({
      taskId,
      taskTitle: `Bremse ${make}`,
      taskStatus: 'NOT_STARTED',
      orderId: `order-${taskId}`,
      orderNumber,
      reportedComplaint: null,
      vehicle: { id: `v-${taskId}`, make, model: 'A4', year: 2019, plate },
      bay: null,
      sequence: 1,
      scheduledDate: null,
      partLines: [],
      updatedAt: '2026-08-27T10:00:00.000Z',
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            item('11111111-1111-4111-8111-111111111111', 'W-7741UA', 'Audi', 'WO-2026-0201'),
            item('22222222-2222-4222-8222-222222222222', 'W-1234XY', 'Skoda', 'WO-2026-0202'),
          ],
        }),
      }),
    )

    await corePage.navigate('/mechanic/queue')
    const search = page.getByRole('searchbox', { name: DE_WORKSHOP.mechanic.queue.searchAria })
    await expect(search).toBeVisible()

    const expectAudiOnly = async (query: string) => {
      await search.fill(query)
      await expect(page.getByText('Bremse Audi')).toBeVisible()
      await expect(page.getByText('Bremse Skoda')).toHaveCount(0)
    }

    await expectAudiOnly('W 7741 UA')
    await testInfo.attach('mechanic-queue-search-spaces-de-390', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await expectAudiOnly('w7741ua')
    await testInfo.attach('mechanic-queue-search-lowercase-de-390', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await expectAudiOnly('W-7741-UA')
    await testInfo.attach('mechanic-queue-search-hyphens-de-390', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await search.fill('W 9999 XX')
    await expect(page.getByText('Bremse Audi')).toHaveCount(0)
    await testInfo.attach('mechanic-queue-search-no-results-de-390', {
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
      const line = (id: string, status: string | null) => ({ id, description: 'Brake Pads', qty: 2, partExecutionStatus: status })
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
})
