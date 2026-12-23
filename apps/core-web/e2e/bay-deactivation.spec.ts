import { expect, test, type Page } from '@playwright/test'
import type { PlannerBooking } from '../src/api/workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockBay, createMockListResponse } from './utils/mock-factories'
import { isTableRow } from './utils/list-row'

const FLOW_API_PREFIXES = ['/api/bays', '/api/workshop']

/**
 * Page errors, console errors and failed requests/4xx/5xx responses of this flow's endpoints. The browser's own
 * "Failed to load resource" console line is skipped because the response listener reports the same failure with its URL.
 * App-shell calls the harness does not mock (e.g. /api/me/sites) are not part of the flow.
 */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  const inFlow = (url: string) => FLOW_API_PREFIXES.some((prefix) => new URL(url).pathname.startsWith(prefix))
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400 && inFlow(response.url())) {
      errors.push(`${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`)
    }
  })
  page.on('requestfailed', (request) => {
    if (inFlow(request.url())) errors.push(`${request.method()} ${new URL(request.url()).pathname} failed`)
  })
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text())
    }
  })
  return errors
}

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
  if (await isTableRow(page, 'Bühne 1')) {
    await row.getByRole('cell').last().click({ button: 'right' })
  } else {
    // Phone list: the row actions dropdown.
    await page.getByRole('listitem').filter({ hasText: 'Bühne 1' }).getByRole('button', { name: /Aktionen für Bühne 1/ }).click()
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
      const errors = collectBrowserErrors(page)
      const calls = await mockBaySettings(page, { openOrders: 3 })

      await test.step('cancel keeps the bay active', async () => {
        await openDeactivate(page)
        await confirmDialog(page).getByRole('button', { name: 'Abbrechen' }).click()
        await expect(confirmDialog(page)).toBeHidden()
        expect(calls).toEqual([])
      })

      await test.step('confirm shows count and planner link, then saves', async () => {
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
        expect(errors).toEqual([])
      })
    })

    test('WHEN a bay has no open orders THEN it is deactivated without a question', async ({ page }) => {
      const calls = await mockBaySettings(page, { openOrders: 0 })
      await openDeactivate(page)

      await expect.poll(() => calls).toEqual(['PATCH {"isActive":false}'])
      await expect(confirmDialog(page)).toHaveCount(0)
    })

    test('WHEN the booking check fails THEN an error toast shows and the bay is not deactivated', async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page)
      const calls = await mockBaySettings(page, 'fail')
      await openDeactivate(page)

      const toast = page.locator('[data-sonner-toast][data-type="error"]')
      await expect(toast).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      expect(calls).toEqual([])
      // Exactly the deliberately mocked 500, nothing else.
      expect(errors).toEqual(['GET /api/bays/bay-one/deactivation-impact 500'])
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

  async function openPlanner(page: Page, mode: 'day' | 'week') {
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
  }

  for (const mode of ['day'] as const) {
    for (const width of [1280, 375]) {
      test(`WHEN the bay is inactive THEN WO-2026-0001 stays visible on its own row in the ${mode} view at ${width}px and its empty slots take no booking`, async ({ page }, testInfo) => {
        const errors = collectBrowserErrors(page)
        await page.setViewportSize({ width, height: 812 })
        await openPlanner(page, mode)

        await expect(page.getByText('Bühne 1 (inaktiv)')).toBeVisible()
        await expect(page.getByTestId('planner-booking-wo-1')).toBeVisible()
        const inactiveSlots =
          mode === 'day'
            ? page.locator(`[data-testid^="planner-slot-${bayOne.id}__"]`)
            : page.locator(`[data-testid^="planner-week-slot-${bayOne.id}__"] button[aria-label]`)
        await expect(inactiveSlots.first()).toBeDisabled()
        const activeSlots =
          mode === 'day'
            ? page.locator(`[data-testid^="planner-slot-${bayTwo.id}__"]`)
            : page.locator(`[data-testid^="planner-week-slot-${bayTwo.id}__"] button[aria-label]`)
        await expect(activeSlots.first()).toBeEnabled()
        expect(errors).toEqual([])
        await testInfo.attach(`planner-inactive-bay-row-${mode}-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  }

  test('WHEN WO-2026-0001 is dragged from the inactive bay to Bühne 2 THEN the reschedule carries the new bayId', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 1280, height: 812 })
    const orderPath = '/api/workshop/orders/wo-1'
    await page.route(AutoCorePage.apiRouteMatcher(orderPath), (route) =>
      route.fulfill(json({ id: 'wo-1', status: 'SCHEDULED' })),
    )
    await openPlanner(page, 'day')

    const card = page.getByTestId('planner-booking-wo-1')
    const target = page.getByTestId(`planner-slot-${bayTwo.id}__2026-12-07T09:30:00.000Z`)
    const [sourceBox, targetBox] = await Promise.all([card.boundingBox(), target.boundingBox()])
    if (!sourceBox || !targetBox) throw new Error('Expected visible planner elements')

    const patch = page.waitForRequest(
      (request) => new URL(request.url()).pathname === orderPath && request.method() === 'PATCH',
    )
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 })
    await page.mouse.up()

    expect((await patch).postDataJSON()).toMatchObject({
      bayId: bayTwo.id,
      scheduledStartAt: '2026-12-07T09:30:00.000Z',
    })
    expect(errors).toEqual([])
    await testInfo.attach('planner-inactive-bay-rescheduled-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
