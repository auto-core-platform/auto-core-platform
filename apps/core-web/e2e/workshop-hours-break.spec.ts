import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockFinanceSettings } from './utils/mock-factories'

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

type Hour = {
  weekday: number
  isClosed: boolean
  openTime: string
  closeTime: string
  breakStart: string | null
  breakEnd: string | null
}

const weekHours = (withBreak: boolean): Hour[] =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    isClosed: weekday === 7,
    openTime: '07:30',
    closeTime: '17:00',
    breakStart: withBreak && weekday <= 5 ? '12:00' : null,
    breakEnd: withBreak && weekday <= 5 ? '12:30' : null,
  }))

async function mockSettings(page: Page, hours: Hour[], saved: Hour[][], holidays: unknown[] = []) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill(json(createMockFinanceSettings())),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill(json({ data: holidays })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/impact'), (route) =>
    route.fulfill(json({ total: 0, conflicts: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), async (route) => {
    let current = hours
    if (route.request().method() === 'PUT' || route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { openingHours: Hour[] }
      saved.push(body.openingHours)
      current = body.openingHours
    }
    await route.fulfill(
      json({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: current,
      }),
    )
  })
}

test.describe('AUT-2154 Öffnungszeiten mit Pause', () => {
  for (const width of [1280, 375]) {
    test(`WHEN a break is added to Monday and applied to Mon-Fri THEN it is saved for all five weekdays (${width}px)`, async ({ page }, testInfo) => {
      const saved: Hour[][] = []
      await mockSettings(page, weekHours(false), saved)
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/settings/hours')

      const addBreak = page.getByRole('button', { name: 'Pause hinzufügen Montag' })
      await expect(addBreak).toBeVisible()
      if (width === 375) {
        expect((await addBreak.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
      }
      await addBreak.click()
      await expect(page.getByLabel('Pausenbeginn Montag')).toHaveValue('12:00')
      await page.getByRole('button', { name: 'Mo auf Mo–Fr übernehmen' }).click()
      await expect(page.getByLabel('Pausenende Freitag')).toHaveValue('12:30')
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
      await testInfo.attach(`hours-break-applied-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByRole('button', { name: 'Zeiten speichern' }).click()
      await expect.poll(() => saved.length).toBe(1)
      expect(saved[0].filter((hour) => hour.breakStart === '12:00').map((hour) => hour.weekday)).toEqual([1, 2, 3, 4, 5])
      expect(saved[0].find((hour) => hour.weekday === 6)?.breakStart).toBeNull()
    })
  }

  test('WHEN the break lies outside the opening hours THEN saving is refused with a message', async ({ page }, testInfo) => {
    const saved: Hour[][] = []
    const hours = weekHours(false).map((hour) =>
      hour.weekday === 1 ? { ...hour, breakStart: '18:00', breakEnd: '18:30' } : hour,
    )
    await mockSettings(page, hours, saved)
    await page.setViewportSize({ width: 375, height: 900 })
    await page.goto('/settings/hours')
    await page.getByRole('button', { name: 'Zeiten speichern' }).click()
    const toast = page.locator('[data-sonner-toast]', { hasText: 'Die Pause am Montag muss innerhalb der Öffnungszeit liegen' })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect(toast).toHaveCSS('opacity', '1')
    expect(saved).toEqual([])
    // Tall viewport: the invalid Monday break and the toast are both in view, clear of the bottom nav.
    await page.setViewportSize({ width: 375, height: 1500 })
    await expect(page.getByLabel('Pausenbeginn Montag')).toHaveValue('18:00')
    await expect(toast).toBeVisible()
    await testInfo.attach('hours-break-invalid-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN a weekday has a break THEN the planner greys out the break slot and takes no booking there', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-12-07T04:00:00.000Z'))
    const openings = weekHours(true)
    const bay = { id: 'bay-1', name: 'Bühne 1', sortOrder: 1, isActive: true }
    const planner = {
      timezone: 'Europe/Vienna',
      slotMinutes: 30,
      range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-07T23:00:00.000Z' },
      bays: [bay],
      openings,
      holidays: [],
      employeesAway: [],
      bookings: [],
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
      route.fulfill(
        json({ timezone: 'Europe/Vienna', slotMinutes: 30, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: openings }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill(json(planner)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill(json({ mechanics: [], bays: planner.bays })),
    )
    await page.addInitScript(() => {
      window.localStorage.setItem('workshop-planner-view', 'day')
      window.localStorage.setItem('acp:sidebar-collapsed', 'true')
    })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, DE_WORKSHOP.planner.page.title).navigate('/workshop/planner?date=2026-12-07')

    const breakSlot = page.getByTestId('planner-slot-bay-1__2026-12-07T11:00:00.000Z')
    await expect(breakSlot).toBeDisabled()
    await expect(breakSlot).toHaveAttribute('data-break', 'true')
    await expect(page.getByTestId('planner-slot-bay-1__2026-12-07T11:30:00.000Z')).toBeEnabled()
    await breakSlot.scrollIntoViewIfNeeded()
    await testInfo.attach('planner-break-slot-greyed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-2156 Feiertagsliste ab heute', () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
  const holiday = (id: string, name: string, observedOn: string) => ({
    id,
    name,
    observedOn,
    repeatsAnnually: false,
    isClosed: true,
    openTime: null,
    closeTime: null,
    source: 'IMPORTED',
  })

  for (const width of [1280, 375]) {
    test(`WHEN holidays include past ones THEN the list starts with the next and past ones show via toggle (${width}px)`, async ({ page }, testInfo) => {
      await mockSettings(page, weekHours(false), [], [
        holiday('h1', 'Vergangener Feiertag', day(-120)),
        holiday('h2', 'Naechster Feiertag', day(10)),
      ])
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/settings/hours')

      const next = page.getByText('Naechster Feiertag')
      await expect(next).toBeVisible()
      await expect(page.getByText('Vergangener Feiertag')).toHaveCount(0)
      await next.scrollIntoViewIfNeeded()
      await testInfo.attach(`holidays-upcoming-only-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const toggle = page.getByLabel('Vergangene anzeigen')
      expect((await toggle.boundingBox())?.height ?? 0).toBeGreaterThan(0)
      await toggle.click()
      await expect(page.getByText('Vergangener Feiertag')).toBeVisible()
      await testInfo.attach(`holidays-past-shown-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
