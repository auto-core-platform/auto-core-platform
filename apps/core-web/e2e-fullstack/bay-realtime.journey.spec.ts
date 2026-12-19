import { expect, request, test } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { authHeaders } from './workshop-checkout-invoice.flow.support.ts'

type Settings = {
  timezone: string
  slotMinutes: number
  holidayCountryIso: string
  holidaySubdivisionCode: string | null
  openingHours: OpeningHour[]
}

type OpeningHour = {
  weekday: number
  isClosed: boolean
  openTime: string
  closeTime: string
  breakStart?: string | null
  breakEnd?: string | null
}

/** The next Wednesday at least a week ahead, derived from the clock, so the planner day is open. */
function plannerDate() {
  const day = new Date(Date.now() + 7 * 86_400_000)
  day.setUTCDate(day.getUTCDate() + ((3 - day.getUTCDay() + 7) % 7))
  return day.toISOString().slice(0, 10)
}

/**
 * AUT-2605: a second session (board and planner tabs) shows a bay renamed in the first session (BAY event) and a new
 * slot length (SITE event) without reload. The fixture tenant is shared, so the journey restores both in `finally`.
 */
for (const viewport of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`advisor B's open board and planner follow a bay rename and a slot change of advisor A without reload at ${viewport.name} px`, async ({ browser }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const headers = authHeaders(fixture)
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
    const board = await context.newPage()
    const planner = await context.newPage()
    const advisorA = await request.newContext({ baseURL: `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}` })
    const stamp = Date.now().toString().slice(-6)
    const oldName = `Pilot customer bay ${stamp}`
    const newName = `Pilot customer bay renamed ${stamp}`
    let bayId = ''
    let original: Settings | null = null
    try {
      const settingsResponse = await advisorA.get('/api/workshop/settings', { headers })
      expect(settingsResponse.ok(), await settingsResponse.text()).toBeTruthy()
      const current = (await settingsResponse.json()) as Settings
      original = {
        timezone: current.timezone,
        slotMinutes: current.slotMinutes,
        holidayCountryIso: current.holidayCountryIso,
        holidaySubdivisionCode: current.holidaySubdivisionCode ?? null,
        // Only the fields the PUT accepts; a null break is left out.
        openingHours: current.openingHours.map(({ weekday, isClosed, openTime, closeTime, breakStart, breakEnd }) => ({
          weekday,
          isClosed,
          openTime,
          closeTime,
          ...(breakStart && breakEnd ? { breakStart, breakEnd } : {}),
        })),
      }
      const created = await advisorA.post('/api/bays', { headers, data: { name: oldName } })
      expect(created.ok(), await created.text()).toBeTruthy()
      bayId = ((await created.json()) as { id: string }).id

      await board.goto('/workshop/board?view=bay')
      await expect(board.getByText(oldName).first()).toBeVisible()
      await planner.goto(`/workshop/planner?date=${plannerDate()}`)
      await expect(planner.getByText(oldName).first()).toBeVisible()
      const slots = planner.locator(`[data-testid^="planner-slot-${bayId}__"]`)
      await expect(slots.first()).toBeAttached()
      const slotsBefore = await slots.count()
      for (const page of [board, planner]) {
        await page.evaluate(() => {
          ;(window as unknown as { __noReload?: boolean }).__noReload = true
        })
      }

      const renamed = await advisorA.patch(`/api/bays/${bayId}`, { headers, data: { name: newName } })
      expect(renamed.ok(), await renamed.text()).toBeTruthy()
      await expect(board.getByText(newName).first()).toBeVisible({ timeout: 20_000 })
      await expect(board.getByText(oldName)).toHaveCount(0)
      await expect(planner.getByText(newName).first()).toBeVisible({ timeout: 20_000 })
      // At 375 px the renamed lane sits below the fold; the screenshot must show it.
      await board.getByText(newName).first().scrollIntoViewIfNeeded()
      await testInfo.attach(`board-bay-renamed-without-reload-de-${viewport.name}`, {
        body: await board.screenshot(),
        contentType: 'image/png',
      })

      const newSlotMinutes = original.slotMinutes === 15 ? 30 : 15
      const updated = await advisorA.put('/api/workshop/settings', {
        headers,
        data: { ...original, slotMinutes: newSlotMinutes },
      })
      expect(updated.ok(), await updated.text()).toBeTruthy()
      // Shorter slots mean more grid cells for the same day, longer slots fewer.
      await expect
        .poll(async () => slots.count(), { timeout: 20_000 })
        .not.toBe(slotsBefore)
      if (newSlotMinutes < original.slotMinutes) {
        expect(await slots.count()).toBeGreaterThan(slotsBefore)
      } else {
        expect(await slots.count()).toBeLessThan(slotsBefore)
      }
      await testInfo.attach(`planner-slot-length-changed-without-reload-de-${viewport.name}`, {
        body: await planner.screenshot(),
        contentType: 'image/png',
      })

      // Neither page was reloaded: the in-page flag set before the changes is still there.
      for (const page of [board, planner]) {
        expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
      }
    } finally {
      if (original) {
        const restored = await advisorA.put('/api/workshop/settings', { headers, data: original })
        if (!restored.ok()) console.error(`Restoring workshop settings failed: ${restored.status()}`)
      }
      // A second active bay would make the Cmd+K command flow's bay ambiguous.
      if (bayId) await advisorA.patch(`/api/bays/${bayId}`, { headers, data: { isActive: false } })
      await advisorA.dispose()
      await context.close()
    }
  })
}
