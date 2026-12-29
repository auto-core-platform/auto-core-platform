import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { heightOf } from './utils/height-of'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-2308: three staged parts are booked with ONE tap ("Alle Teile erhalten"); the blocked "Abschließen" names the own action without hover.
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const taskDetailText = deWorkshop.mechanic.taskDetail


function detail(lineItems: unknown[], blockedByParts: boolean, stagingToteCode: string | null = null) {
  return {
    taskId: TASK_ID,
    taskTitle: 'Ölservice nach Herstellervorgabe',
    taskStatus: 'IN_PROGRESS',
    hasOpenLaborEntry: true,
    mechanicNotes: '',
    orderId: 'order-1',
    orderNumber: 'WO-2026-0004',
    reportedComplaint: null,
    odometer: 80000,
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
    bay: null,
    stagingToteCode,
    sequence: 1,
    scheduledDate: null,
    blockedByParts,
    lineItems,
    createdAt: '2026-08-27T10:00:00.000Z',
    updatedAt: '2026-08-27T10:00:00.000Z',
  }
}

/** Console errors, page errors, failed requests and 4xx/5xx responses, minus an explicitly allowed intended refusal. */
function collectProblems(page: Page, allowed?: { status: number; urlPart: string }) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    if (allowed && message.text().includes(`status of ${allowed.status}`) && message.location().url.includes(allowed.urlPart)) return
    problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() < 400) return
    if (allowed && response.status() === allowed.status && response.url().includes(allowed.urlPart)) return
    problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockApis(page: Page, task: () => unknown) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(task())))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
}


const stagedLine = (id: string, description: string) => ({
  id,
  type: 'PART',
  description,
  qty: 1,
  partExecutionStatus: 'STAGED',
  blocksCompletion: true,
})
const issued = (line: ReturnType<typeof stagedLine>) => ({ ...line, partExecutionStatus: 'CONSUMED', blocksCompletion: false })
const lines = [stagedLine('line-1', 'OF-1007-MAH'), stagedLine('line-2', 'WB-1016-AUD'), stagedLine('line-3', 'WB-1022-MAN')]

const completeButton = (page: Page) => page.getByRole('button', { name: taskDetailText.header.complete, exact: true })
const receiveAllButton = (page: Page) => page.getByRole('button', { name: /^Alle Teile erhalten/ })

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '768', width: 768, height: 1024 },
]) {
  test.describe(`Receive all staged parts (AUT-2308, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: true })

    test('3 staged parts: one tap books all, Abschließen becomes enabled', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      let received = false
      let receiveAllCalls = 0
      await mockApis(page, () => detail(received ? lines.map(issued) : lines, !received, 'ZZ-TOTE-1'))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts-receive-all`), (route) => {
        receiveAllCalls += 1
        received = true
        return route.fulfill(json(detail(lines.map(issued), false, 'ZZ-TOTE-1')))
      })
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      // Blocked: the reason is visible without hover and names the mechanic's own action.
      await expect(completeButton(page)).toBeDisabled()
      await expect(page.locator('#task-complete-reason')).toHaveText(taskDetailText.header.completeBlockedStaged)
      await expect(page.locator('#task-complete-reason')).toContainText('Teile erhalten')
      await expect(completeButton(page)).not.toHaveAttribute('title')
      const button = receiveAllButton(page)
      await expect(button).toHaveText('Alle Teile erhalten (3)')
      expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`mechanic-receive-all-offered-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      await button.tap()

      await expect(completeButton(page)).toBeEnabled()
      await expect(page.locator('#task-complete-reason')).toHaveCount(0)
      await expect(receiveAllButton(page)).toHaveCount(0)
      expect(receiveAllCalls).toBe(1)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-receive-all-done-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('single staged part: no "Alle Teile erhalten", per-line button only', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, () => detail([lines[0]], true, 'ZZ-TOTE-1'))
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await expect(page.getByRole('button', { name: `Teile erhalten: ${lines[0].description}` })).toBeVisible()
      await expect(receiveAllButton(page)).toHaveCount(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-receive-single-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('server refuses: error toast, nothing is booked, buttons stay usable', async ({ page }, testInfo) => {
      const problems = collectProblems(page, { status: 422, urlPart: '/parts-receive-all' })
      await mockApis(page, () => detail(lines, true, 'ZZ-TOTE-1'))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts-receive-all`), (route) =>
        route.fulfill(json({ statusCode: 422, message: 'No staged parts to receive for this task.' }, 422)),
      )
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await receiveAllButton(page).tap()

      await expect(page.locator('[data-sonner-toast]').first()).toBeVisible()
      await expect(receiveAllButton(page)).toBeEnabled()
      await expect(completeButton(page)).toBeDisabled()
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-receive-all-refused-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Receive a partly staged line at the tablet (AUT-4106)', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test('WHEN 1 of 3 lies ready THEN one tap receives it and the rest stays open', async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    const line = { id: 'line-1', type: 'PART', description: 'OF-1007-MAH', qty: 3, unit: 'pcs', partExecutionStatus: 'PENDING_PICK', blocksCompletion: true }
    let received = false
    const current = () => detail([received ? { ...line, consumedQty: 1 } : { ...line, stagedQty: 1 }], true, 'VIE-TOTE-12')
    await mockApis(page, current)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts/line-1/receive`), (route) => {
      received = true
      return route.fulfill(json(current()))
    })
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    await expect(page.getByText('1 von 3 bereit in VIE-TOTE-12')).toBeVisible()
    const button = page.getByRole('button', { name: `1 Stk. erhalten: ${line.description}` })
    await expect.poll(heightOf(button)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut-4106-mechanic-partly-ready-de-768', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await button.tap()

    await expect(button).toHaveCount(0)
    await expect(page.getByText(/bereit in VIE-TOTE-12/)).toHaveCount(0)
    await expect(completeButton(page)).toBeDisabled()
    expect(problems, 'console, page and request errors').toEqual([])
    await testInfo.attach('aut-4106-mechanic-rest-open-de-768', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})

