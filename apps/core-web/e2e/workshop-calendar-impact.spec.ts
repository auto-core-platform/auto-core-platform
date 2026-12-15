import { test, expect, type Page } from '@playwright/test'
import type { PlannerBooking } from '../src/api/workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const OPENINGS = [
  { weekday: 1, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 2, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 3, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 4, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 6, isClosed: false, openTime: '08:00', closeTime: '12:00' },
  { weekday: 7, isClosed: true, openTime: '07:30', closeTime: '17:00' },
]

const SETTINGS = {
  timezone: 'Europe/Vienna',
  slotMinutes: 60,
  holidayCountryIso: 'AT',
  holidaySubdivisionCode: null,
  openingHours: OPENINGS,
}

const CONFLICT_SATURDAY = {
  orderId: 'order-0010',
  orderNumber: 'WO-2026-0010',
  customerName: 'Muster GmbH',
  scheduledStartAt: '2026-12-12T09:00:00.000Z',
  scheduledEndAt: '2026-12-12T10:30:00.000Z',
  reason: 'CLOSED',
}
const CONFLICT_MONDAY = {
  orderId: 'order-0001',
  orderNumber: 'WO-2026-0001',
  customerName: 'Anna Beispiel',
  scheduledStartAt: '2026-12-07T08:00:00.000Z',
  scheduledEndAt: '2026-12-07T09:30:00.000Z',
  reason: 'CLOSED',
}

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

async function mockHoursApis(page: Page, conflicts: unknown[]) {
  const writes = { settings: 0, holidays: 0, impactBodies: [] as unknown[] }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), async (route) => {
    if (route.request().method() === 'PUT') {
      writes.settings += 1
      await route.fulfill(json(route.request().postDataJSON()))
      return
    }
    await route.fulfill(json(SETTINGS))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), async (route) => {
    if (route.request().method() === 'POST') {
      writes.holidays += 1
      await route.fulfill(
        json(
          {
            id: 'holiday-new',
            name: 'Betriebsversammlung',
            observedOn: '2026-12-07',
            repeatsAnnually: false,
            isClosed: true,
            openTime: null,
            closeTime: null,
            source: 'MANUAL',
          },
          201,
        ),
      )
      return
    }
    await route.fulfill(json({ data: [] }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/impact'), (route) => {
    writes.impactBodies.push(route.request().postDataJSON())
    return route.fulfill(json({ total: conflicts.length, conflicts }))
  })
  return writes
}

test.describe('AUT-2137: calendar changes check booked appointments', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T08:00:00.000Z'))
  })

  for (const width of [375]) {
    test(`closing Saturday lists WO-2026-0010 and saves only after confirmation at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const writes = await mockHoursApis(page, [CONFLICT_SATURDAY])
      await new AutoCorePage(page, '').navigate('/settings/hours')

      await page.locator('#weekday-closed-6').click()
      await page.getByRole('button', { name: deSettings.workshopHours.saveHours }).click()

      const dialog = page.getByTestId('calendar-impact-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText('WO-2026-0010')).toBeVisible()
      await expect(dialog.getByText(/Muster GmbH/)).toBeVisible()
      expect(writes.settings).toBe(0)
      await testInfo.attach(`calendar-impact-saturday-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const confirm = dialog.getByRole('button', { name: deSettings.workshopHours.impact.saveAnyway })
      expect((await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(width === 375 ? 44 : 32)
      await confirm.click()
      await expect.poll(() => writes.settings).toBe(1)
    })
  }

  test('holiday 07.12. lists WO-2026-0001, cancel keeps the holiday unsaved', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const writes = await mockHoursApis(page, [CONFLICT_MONDAY])
    await new AutoCorePage(page, '').navigate('/settings/hours')

    await page.getByRole('button', { name: deSettings.workshopHours.holidays.createButton }).click()
    await page.locator('#holiday-name').fill('Betriebsversammlung')
    await page.locator('#holiday-date').fill('2026-12-07')
    await page.getByRole('button', { name: deSettings.workshopHours.holidayDialog.create }).click()

    const dialog = page.getByTestId('calendar-impact-dialog')
    await expect(dialog.getByText('WO-2026-0001')).toBeVisible()
    // Only the fields the impact DTO accepts (the API rejects unknown properties such as name).
    expect(writes.impactBodies).toEqual([
      { holiday: { observedOn: '2026-12-07', repeatsAnnually: false, isClosed: true } },
    ])
    await expect(dialog.getByRole('link', { name: deSettings.workshopHours.impact.openPlanner })).toHaveAttribute(
      'href',
      '/workshop/planner?date=2026-12-07',
    )
    await testInfo.attach('calendar-impact-holiday-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: deSettings.workshopHours.impact.cancel }).click()
    await expect(dialog).toBeHidden()
    expect(writes.holidays).toBe(0)
  })

  test('without affected appointments the holiday is saved directly', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const writes = await mockHoursApis(page, [])
    await new AutoCorePage(page, '').navigate('/settings/hours')

    await page.getByRole('button', { name: deSettings.workshopHours.holidays.createButton }).click()
    await page.locator('#holiday-name').fill('Betriebsversammlung')
    await page.locator('#holiday-date').fill('2026-12-07')
    await page.getByRole('button', { name: deSettings.workshopHours.holidayDialog.create }).click()

    await expect.poll(() => writes.holidays).toBe(1)
    await expect(page.getByTestId('calendar-impact-dialog')).toHaveCount(0)
    await testInfo.attach('calendar-impact-none-saved-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  type PlannerCase = { date: string; startAt: string; endAt: string; holidays: unknown[]; label: string }

  async function expectPlannerConflict(page: Page, c: PlannerCase) {
    await page.setViewportSize({ width: 1280, height: 900 })
    const problems: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console: ${msg.text()}`)
    })
    page.on('response', (res) => {
      if (res.status() >= 400) problems.push(`http ${res.status()}: ${res.url()}`)
    })
    const bay = { id: 'bay-1', name: 'Bühne 2', isActive: true, sortOrder: 1 }
    const booking: PlannerBooking = {
      orderId: 'order-0001',
      orderNumber: 'WO-2026-0001',
      bayId: bay.id,
      status: 'SCHEDULED',
      occupancyKind: 'BOOKING',
      scheduledStartAt: c.startAt,
      scheduledEndAt: c.endAt,
      vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-12345AB' },
    }
    const planner = {
      timezone: 'Europe/Vienna',
      slotMinutes: 60,
      range: { from: `${c.date}T00:00:00.000Z`, to: `${c.date}T23:59:59.000Z` },
      bays: [bay],
      openings: OPENINGS,
      holidays: c.holidays,
      employeesAway: [],
      bookings: [booking],
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) => route.fulfill(json(SETTINGS)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill(json(planner)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill(json({ mechanics: [], bays: planner.bays })),
    )
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
    }
    await page.addInitScript(() => {
      window.localStorage.setItem('workshop-planner-view', 'day')
      window.localStorage.setItem('acp:sidebar-collapsed', 'true')
    })
    await new AutoCorePage(page, deWorkshop.planner.page.title).navigate(`/workshop/planner?date=${c.date}`)

    const card = page.getByTestId('planner-booking-order-0001')
    await expect(card).toHaveAttribute('data-conflict', 'true')
    await expect(card.getByTestId('planner-booking-conflict')).toHaveText(c.label)
    expect(problems).toEqual([])
  }

  test('planner marks the appointment on a holiday as closed with its name', async ({ page }, testInfo) => {
    await expectPlannerConflict(page, {
      date: '2030-12-02',
      startAt: '2030-12-02T08:00:00.000Z',
      endAt: '2030-12-02T09:30:00.000Z',
      holidays: [{ date: '2030-12-02', name: 'Betriebsversammlung', isClosed: true, openTime: null, closeTime: null }],
      label: deWorkshop.planner.grid.conflictHoliday.replace('{{name}}', 'Betriebsversammlung'),
    })
    await testInfo.attach('planner-conflict-closed-day-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('planner marks the appointment on a closed weekday as closed', async ({ page }, testInfo) => {
    await expectPlannerConflict(page, {
      date: '2030-12-08',
      startAt: '2030-12-08T08:00:00.000Z',
      endAt: '2030-12-08T09:30:00.000Z',
      holidays: [],
      label: deWorkshop.planner.grid.conflictClosed,
    })
    await testInfo.attach('planner-conflict-closed-weekday-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('planner keeps outside hours for an appointment after closing on an open day', async ({ page }, testInfo) => {
    await expectPlannerConflict(page, {
      date: '2030-12-03',
      startAt: '2030-12-03T16:00:00.000Z',
      endAt: '2030-12-03T17:30:00.000Z',
      holidays: [],
      label: deWorkshop.planner.grid.conflict,
    })
    await testInfo.attach('planner-conflict-after-closing-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
