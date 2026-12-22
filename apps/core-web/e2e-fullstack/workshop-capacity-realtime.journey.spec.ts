import { expect, request, test, type Page } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { authHeaders } from './workshop-checkout-invoice.flow.support.ts'

/** The Monday at least a week ahead, derived from the clock: the first day of that capacity week, shown by default. */
function nextMonday() {
  const day = new Date(Date.now() + 7 * 86_400_000)
  day.setUTCDate(day.getUTCDate() + ((1 - day.getUTCDay() + 7) % 7))
  return day.toISOString().slice(0, 10)
}

/** "2 von 3 Mechanikern · 17 h" of the first shown day as numbers; null while nothing is shown. */
async function firstDayStaffing(page: Page) {
  const text = await page.getByTestId('capacity-day-staffing').first().textContent()
  const match = /(\d+) von (\d+) Mechaniker/.exec(text ?? '')
  return match ? { present: Number(match[1]), count: Number(match[2]) } : null
}

/**
 * AUT-3829: the capacity page of a second session follows a new mechanic, a sick note and a closing day of the first
 * session over the live connection, without reload. The fixture tenant is shared, so all three are undone in `finally`.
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
      await expect(page.getByTestId('capacity-day-staffing').first()).toBeVisible()
      const before = await firstDayStaffing(page)
      const count = before?.count ?? 0
      const present = before?.present ?? 0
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
      await expect.poll(() => firstDayStaffing(page)).toEqual({ present: present + 1, count: count + 1 })
      await shot('capacity-new-mechanic-without-reload')

      const sick = await advisorA.post('/api/hr/leave', {
        headers,
        data: { employeeId, startOn: monday, endOn: monday, leaveType: 'SICK' },
      })
      expect(sick.ok(), await sick.text()).toBeTruthy()
      const leaveId = ((await sick.json()) as { id: string }).id
      undo.push(() => advisorA.post(`/api/hr/leave/${leaveId}/cancel`, { headers, data: { reason: 'e2e cleanup' } }))
      await expect.poll(() => firstDayStaffing(page)).toEqual({ present, count: count + 1 })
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
