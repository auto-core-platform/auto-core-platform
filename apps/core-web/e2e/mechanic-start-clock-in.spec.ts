import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-1492: starting a task while not clocked in offers "Kommen und starten" (one tap, one request) instead of
 * booking order time outside the attendance.
 */
const TASK_ID = '6b536ff6-1f3e-4c1a-9d57-0a3c4f1d9b21'
const text = deWorkshop.mechanic.taskDetail
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const startPath = `/api/mechanic/tasks/${TASK_ID}/start`
const notClocked = { statusCode: 409, code: 'MECHANIC_ATTENDANCE_REQUIRED', message: 'Clock in before starting a task.' }

function detail(started: boolean) {
  return {
    taskId: TASK_ID,
    taskTitle: 'Bremsbeläge vorne erneuern',
    taskStatus: started ? 'IN_PROGRESS' : 'NOT_STARTED',
    hasOpenLaborEntry: started,
    mechanicNotes: '',
    orderId: 'order-1',
    orderNumber: 'WO-2026-0004',
    reportedComplaint: null,
    odometer: 80000,
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
    bay: null,
    sequence: 1,
    scheduledDate: null,
    blockedByParts: false,
    lineItems: [],
    createdAt: '2026-08-27T10:00:00.000Z',
    updatedAt: '2026-08-27T10:00:00.000Z',
  }
}

/** Console errors, page errors and failed requests; the intended 409 on start is the only allowed refusal. */
function collectProblems(page: Page, allow409 = false) {
  const problems: string[] = []
  const intended = (url: string, status: number) => allow409 && status === 409 && url.includes(startPath)
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    if (intended(message.location().url, 409) && message.text().includes('status of 409')) return
    problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && !intended(response.url(), response.status())) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockApis(page: Page, state: { started: boolean }, leaveBlocksClockIn = false) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(detail(state.started))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [], leaveBlocksClockIn })),
  )
}

const startButton = (page: Page) => page.getByRole('button', { name: text.header.start, exact: true })
const sheet = (page: Page) => page.getByRole('alertdialog')

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1024', width: 1024, height: 768 },
]) {
  test.describe(`Start while clocked out (AUT-1492, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('one tap on Kommen und starten sends a single start request with clockIn and starts the task', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
      const problems = collectProblems(page, true)
      const state = { started: false }
      await mockApis(page, state)
      const bodies: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher(startPath), (route) => {
        const body = route.request().postData()
        if (!body) return route.fulfill(json(notClocked, 409))
        bodies.push(JSON.parse(body))
        state.started = true
        return route.fulfill(json(detail(true)))
      })
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await test.step('Starten while clocked out opens the Kommen-und-starten sheet', async () => {
        await startButton(page).click()

        await expect(sheet(page).getByText(text.clockInStart.title)).toBeVisible()
        const confirm = sheet(page).getByRole('button', { name: text.clockInStart.confirm })
        await expect(confirm).toBeVisible()
        expect((await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
        // No error toast: the sheet replaces it.
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
        expect(problems, 'only the intended 409 on start is allowed').toEqual([])
        await testInfo.attach(`mechanic-start-clock-in-sheet-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })

      await test.step('Kommen und starten starts the task with one request', async () => {
        await sheet(page).getByRole('button', { name: text.clockInStart.confirm }).click()

        await expect(sheet(page)).toHaveCount(0)
        const toast = page.locator('[data-sonner-toast]').filter({ hasText: text.lifecycle.toast.taskStarted })
        await expect(toast).toBeVisible()
        await expect(toast).toHaveAttribute('data-mounted', 'true')
        await expect(toast).toHaveCSS('opacity', '1')
        await expect(page.getByRole('button', { name: text.header.pause })).toBeVisible()
        expect(bodies).toEqual([{ clockIn: true }])
        expect(problems, 'only the intended 409 on start is allowed').toEqual([])
        await testInfo.attach(`mechanic-start-clock-in-started-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    })
  })
}

test.describe('Start while clocked in and failure (AUT-1492)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('clocked in: Starten starts directly without the sheet', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    const state = { started: false }
    await mockApis(page, state)
    await page.route(AutoCorePage.apiRouteMatcher(startPath), (route) => {
      state.started = true
      return route.fulfill(json(detail(true)))
    })
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    await startButton(page).click()

    await expect(page.getByRole('button', { name: text.header.pause })).toBeVisible()
    await expect(sheet(page)).toHaveCount(0)
    expect(problems, 'console, page and request errors').toEqual([])
    await testInfo.attach('mechanic-start-clocked-in-direct-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('Kommen und starten fails: error toast, sheet stays open for a retry', async ({ page }, testInfo) => {
    await mockApis(page, { started: false })
    await page.route(AutoCorePage.apiRouteMatcher(startPath), (route) => {
      if (!route.request().postData()) return route.fulfill(json(notClocked, 409))
      return route.fulfill(json({ statusCode: 500, message: 'boom' }, 500))
    })
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    await startButton(page).click()
    await sheet(page).getByRole('button', { name: text.clockInStart.confirm }).click()

    const toast = page.locator('[data-sonner-toast]')
    await expect(toast.first()).toBeVisible()
    await expect(toast.first()).toHaveAttribute('data-mounted', 'true')
    await expect(sheet(page)).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: text.clockInStart.confirm })).toBeEnabled()
    await testInfo.attach('mechanic-start-clock-in-failed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1024', width: 1024, height: 768 },
]) {
  test.describe(`Start on a booked vacation day (AUT-3004, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('the sheet shows the reason and offers no Kommen und starten', async ({ page }, testInfo) => {
      const problems = collectProblems(page, true)
      await mockApis(page, { started: false }, true)
      let clockInRequests = 0
      await page.route(AutoCorePage.apiRouteMatcher(startPath), (route) => {
        if (route.request().postData()) clockInRequests += 1
        return route.fulfill(json(notClocked, 409))
      })
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await startButton(page).click()

      await expect(sheet(page).getByText(text.clockInStart.onLeave)).toBeVisible()
      await expect(sheet(page).getByRole('button', { name: text.clockInStart.confirm })).toHaveCount(0)
      const cancel = sheet(page).getByRole('button', { name: deWorkshop.actions.cancel })
      await expect.poll(async () => Math.round((await cancel.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      expect(clockInRequests).toBe(0)
      expect(problems, 'only the intended 409 on start is allowed').toEqual([])
      await testInfo.attach(`mechanic-start-on-leave-sheet-de-${viewport.name}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    })
  })
}
