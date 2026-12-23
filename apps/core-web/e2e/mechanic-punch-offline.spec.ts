import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deHr from '../../../locales/de/hr.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import enNav from '../../../locales/en/nav.json' with { type: 'json' }
import enHr from '../../../locales/en/hr.json' with { type: 'json' }

/**
 * AUT-2999: a punch without network fails at once with a clear message and is never queued; the reconnect books nothing.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const clockedIn = { state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }

/** Route mocks answer even when the context is offline, so "offline" aborts the mocked API calls like a dropped connection. */
async function mockPunchApis(page: Page) {
  const punches: string[] = []
  const network = { offline: false }
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  // The clock page (/hr/clock) reads these too.
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_IN', remainingLeaveMinutes: 12875, timezone: 'Europe/Vienna' })),
  )
  for (const path of ['/api/hr/leave', '/api/hr/attendance', '/api/hr/attendance/day-totals']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(/\/api\/hr\/attendance\/summary/, (route) => route.fulfill(json({ workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) => {
    if (network.offline) return route.abort('internetdisconnected')
    if (route.request().method() === 'POST') {
      punches.push(route.request().postData() ?? '')
      return route.fulfill(json({ state: 'PAUSED', event: { id: 'evt-1', type: 'PAUSE', occurredAt: '2026-08-27T10:30:00.000Z' } }))
    }
    return route.fulfill(json(clockedIn))
  })
  return { punches, network }
}

/** On a phone the punch bar sits in a bottom sheet behind the "Stempeln" tab; on wide screens it is on the page. */
async function openPunchBar(page: Page, label: string) {
  const tab = page.getByRole('button', { name: label, exact: true })
  if (label && (await tab.count())) await tab.click()
}

/** Console and page errors of the flow; only the load failure of the intentionally dropped request is expected. */
function collectProblems(page: Page) {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    if (message.text().includes('ERR_INTERNET_DISCONNECTED')) return
    problems.push(`console: ${message.text()}`)
  })
  return problems
}

/** Waits until the toast has finished sliding in, so the screenshot shows a readable message. */
async function expectToastSettled(toast: Locator) {
  await expect(toast).toBeVisible({ timeout: 2000 })
  await expect(toast).toHaveAttribute('data-visible', 'true')
  await expect(toast).toHaveCSS('opacity', '1')
}

type OfflinePunchOptions = { page: Page; path: string; navLabel: string; pauseLabel: string; message: string }

/** Offline Pause tap: message within 2 s, buttons stay usable, the reconnect books nothing, no console errors. */
async function expectOfflinePunchRejected(options: OfflinePunchOptions, capture: (screenshot: Buffer) => Promise<void>) {
  const { page, path, navLabel, pauseLabel, message } = options
  const { punches, network } = await mockPunchApis(page)
  const problems = collectProblems(page)
  await new AutoCorePage(page, 'Mechanic').navigate(path)
  await openPunchBar(page, navLabel)
  const pause = page.getByRole('button', { name: pauseLabel, exact: true })
  await expect(pause).toBeEnabled()

  network.offline = true
  await pause.click()

  const toast = page.locator('[data-sonner-toast]').filter({ hasText: message })
  await expectToastSettled(toast)
  await expect(pause).toBeEnabled()
  await capture(await page.screenshot())

  network.offline = false
  await expect(pause).toBeEnabled()
  expect(punches).toEqual([])
  expect(problems).toEqual([])
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`WHEN offline and Pause is tapped THEN a clear message shows within 2 s and nothing is booked (AUT-2999, ${viewport.name}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await expectOfflinePunchRejected(
      { page, path: '/mechanic/queue', navLabel: deNav.phoneNav.punch, pauseLabel: deHr.punchBar.pause, message: deHr.punchConfirm.offline },
      (body) => testInfo.attach(`mechanic-punch-offline-message-de-${viewport.name}`, { body, contentType: 'image/png' }),
    )
  })
}

test('WHEN the UI language is English THEN the offline punch message is English', async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
  await page.setViewportSize({ width: 375, height: 812 })
  await expectOfflinePunchRejected(
    { page, path: '/mechanic/queue', navLabel: enNav.phoneNav.punch, pauseLabel: enHr.punchBar.pause, message: enHr.punchConfirm.offline },
    (body) => testInfo.attach('mechanic-punch-offline-message-en-375', { body, contentType: 'image/png' }),
  )
})

test('WHEN offline on the clock page and Pause is tapped THEN the same message shows and nothing is booked later', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await expectOfflinePunchRejected(
    { page, path: '/hr/clock', navLabel: '', pauseLabel: deHr.punchBar.pause, message: deHr.punchConfirm.offline },
    (body) => testInfo.attach('hr-clock-punch-offline-message-de-1280', { body, contentType: 'image/png' }),
  )
})
