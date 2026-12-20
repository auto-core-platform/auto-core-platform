import { expect, test, type Page } from '@playwright/test'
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
  for (const path of ['/api/hr/leave', '/api/hr/attendance']) {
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
  if (await tab.count()) await tab.click()
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`Punch without network (AUT-2999, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('WHEN offline and Pause is tapped THEN a clear message shows within 2 s, the buttons stay usable and the reconnect books nothing', async ({ page }, testInfo) => {
      const { punches, network } = await mockPunchApis(page)
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(error.message))
      await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
      await openPunchBar(page, deNav.phoneNav.punch)
      const pause = page.getByRole('button', { name: deHr.punchBar.pause, exact: true })
      await expect(pause).toBeEnabled()

      network.offline = true
      await pause.click()

      const toast = page.locator('[data-sonner-toast]').filter({ hasText: deHr.punchConfirm.offline })
      await expect(toast).toBeVisible({ timeout: 2000 })
      await expect(page.getByRole('button', { name: deHr.punchBar.clockOut, exact: true })).toBeEnabled()
      await expect(pause).toBeEnabled()
      await testInfo.attach(`mechanic-punch-offline-message-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      network.offline = false
      await page.waitForTimeout(2000)
      expect(punches).toEqual([])
      expect(pageErrors).toEqual([])
    })
  })
}

test('WHEN the UI language is English THEN the offline punch message is English', async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
  await page.setViewportSize({ width: 375, height: 812 })
  const { network } = await mockPunchApis(page)
  await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
  await openPunchBar(page, enNav.phoneNav.punch)
  const pause = page.getByRole('button', { name: enHr.punchBar.pause, exact: true })
  await expect(pause).toBeEnabled()

  network.offline = true
  await pause.click()

  await expect(page.locator('[data-sonner-toast]').filter({ hasText: enHr.punchConfirm.offline })).toBeVisible({ timeout: 2000 })
  await testInfo.attach('mechanic-punch-offline-message-en-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN offline on the clock page and Pause is tapped THEN the same message shows and nothing is booked later', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const { punches, network } = await mockPunchApis(page)
  await new AutoCorePage(page, 'Mechanic').navigate('/hr/clock')
  const pause = page.getByRole('button', { name: deHr.punchBar.pause, exact: true })
  await expect(pause).toBeEnabled()

  network.offline = true
  await pause.click()

  await expect(page.locator('[data-sonner-toast]').filter({ hasText: deHr.punchConfirm.offline })).toBeVisible({ timeout: 2000 })
  await expect(pause).toBeEnabled()
  await testInfo.attach('hr-clock-punch-offline-message-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  network.offline = false
  await page.waitForTimeout(2000)
  expect(punches).toEqual([])
})
