import { expect, test, type Page } from '@playwright/test'
import type { PlannerBooking } from '../src/api/workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockBay, createMockListResponse } from './utils/mock-factories'

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

const bayOne = createMockBay({ id: 'bay-one', name: 'Bühne 1', sortOrder: 1 })
const bayTwo = createMockBay({ id: 'bay-two', name: 'Bühne 2', sortOrder: 2 })

async function mockBaySettings(page: Page, impact: { openOrders: number } | 'fail') {
  const calls: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) =>
    route.fulfill(json(createMockListResponse([bayOne, bayTwo]))),
  )
  await page.route(/\/api\/bays\/bay-one\/deactivation-impact$/, (route) =>
    impact === 'fail' ? route.fulfill(json({}, 500)) : route.fulfill(json(impact)),
  )
  await page.route(/\/api\/bays\/bay-one$/, (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${request.postData() ?? ''}`.trim())
    return route.fulfill(json({ ...bayOne, isActive: false }))
  })
  return calls
}

async function openDeactivate(page: Page) {
  await new AutoCorePage(page, DE_SETTINGS.tabs.bays).navigate('/settings/bays')
  const row = page.getByRole('row').filter({ hasText: 'Bühne 1' })
  if (await row.count()) {
    await row.getByRole('cell').last().click({ button: 'right' })
  } else {
    // Phone list: the row actions dropdown.
    await page.getByRole('listitem').filter({ hasText: 'Bühne 1' }).getByRole('button', { name: /Zeilenaktionen/ }).click()
  }
  await page
    .getByRole('menuitem', { name: DE_SETTINGS.legalEntities.table.deactivate, exact: true })
    .or(page.getByRole('button', { name: DE_SETTINGS.legalEntities.table.deactivate, exact: true }))
    .click()
}

const confirmDialog = (page: Page) => page.getByRole('alertdialog', { name: DE_SETTINGS.bays.deactivate.title })

for (const width of [1280, 375]) {
  test.describe(`AUT-2136 bay deactivation at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN a bay with open orders is deactivated THEN a confirmation shows the count and a planner link and nothing is saved before confirming', async ({ page }, testInfo) => {
      const calls = await mockBaySettings(page, { openOrders: 3 })
      await openDeactivate(page)

      const dialog = confirmDialog(page)
      await expect(dialog).toContainText('3 offene Aufträge auf Bühne 1')
      await expect(dialog.getByRole('link', { name: DE_SETTINGS.bays.deactivate.plannerLink })).toHaveAttribute(
        'href',
        '/workshop/planner',
      )
      expect(calls).toEqual([])
      await testInfo.attach(`bay-deactivate-confirm-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await dialog.getByRole('button', { name: DE_SETTINGS.bays.deactivate.confirm }).click()
      await expect.poll(() => calls).toEqual(['PATCH {"isActive":false}'])
    })

    test('WHEN the confirmation is cancelled THEN the bay stays active', async ({ page }) => {
      const calls = await mockBaySettings(page, { openOrders: 1 })
      await openDeactivate(page)

      await confirmDialog(page).getByRole('button', { name: 'Abbrechen' }).click()
      await expect(confirmDialog(page)).toBeHidden()
      expect(calls).toEqual([])
    })

    test('WHEN a bay has no open orders THEN it is deactivated without a question', async ({ page }) => {
      const calls = await mockBaySettings(page, { openOrders: 0 })
      await openDeactivate(page)

      await expect.poll(() => calls).toEqual(['PATCH {"isActive":false}'])
      await expect(confirmDialog(page)).toHaveCount(0)
    })

    test('WHEN the booking check fails THEN an error toast shows and the bay is not deactivated', async ({ page }, testInfo) => {
      const calls = await mockBaySettings(page, 'fail')
      await openDeactivate(page)

      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
      expect(calls).toEqual([])
      await testInfo.attach(`bay-deactivate-check-failed-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('AUT-2136 planner keeps bookings on a deactivated bay', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-07T04:00:00.000Z'))
  })

  const booking: PlannerBooking = {
    orderId: 'wo-1',
    orderNumber: 'WO-2026-0001',
    bayId: bayOne.id,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    scheduledStartAt: '2026-12-07T07:00:00.000Z',
    scheduledEndAt: '2026-12-07T09:00:00.000Z',
    vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-123UA' },
  }

  for (const mode of ['day', 'week'] as const) {
    for (const width of [1280, 375]) {
      test(`WHEN the bay is inactive THEN WO-2026-0001 stays visible on its own row in the ${mode} view at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 812 })
        const openings = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          isClosed: false,
          openTime: '07:30',
          closeTime: '17:00',
        }))
        const planner = {
          timezone: 'Europe/Vienna',
          slotMinutes: 60,
          range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-07T23:00:00.000Z' },
          bays: [
            { id: bayTwo.id, name: bayTwo.name, sortOrder: 2, isActive: true },
            { id: bayOne.id, name: bayOne.name, sortOrder: 1, isActive: false },
          ],
          openings,
          holidays: [],
          employeesAway: [],
          bookings: [booking],
        }
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
          route.fulfill(
            json({
              timezone: planner.timezone,
              slotMinutes: 60,
              holidayCountryIso: 'AT',
              holidaySubdivisionCode: null,
              openingHours: openings,
            }),
          ),
        )
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill(json(planner)))
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
          route.fulfill(json({ mechanics: [], bays: planner.bays })),
        )
        await page.addInitScript((view) => {
          window.localStorage.setItem('workshop-planner-view', view)
          window.localStorage.setItem('acp:sidebar-collapsed', 'true')
        }, mode)
        await new AutoCorePage(page, DE_WORKSHOP.planner.page.title).navigate('/workshop/planner?date=2026-12-07')

        await expect(page.getByText('Bühne 1 (inaktiv)')).toBeVisible()
        await expect(page.getByTestId('planner-booking-wo-1')).toBeVisible()
        await testInfo.attach(`planner-inactive-bay-row-${mode}-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  }
})
