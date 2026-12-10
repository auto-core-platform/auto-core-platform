import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/** AUT-1867: mechanic column header shows planned vs. target hours and flags overload. */
test.describe('AUT-1867: Workshop board workload per mechanic', () => {
  const baseOrder = {
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  const orders = [
    { ...baseOrder, id: 'o1', orderNumber: 'WO-1', mechanicId: 'emp-lukas', plannedLaborHours: 3, plannedLaborHoursToday: 3 },
    { ...baseOrder, id: 'o2', orderNumber: 'WO-2', mechanicId: 'emp-lukas', plannedLaborHours: 2.5, plannedLaborHoursToday: 2.5 },
    // Planned for a later day: shows on the card, but does not load today's column.
    { ...baseOrder, id: 'o4', orderNumber: 'WO-4', mechanicId: 'emp-lukas', plannedLaborHours: 8, plannedLaborHoursToday: 0 },
    { ...baseOrder, id: 'o3', orderNumber: 'WO-3', mechanicId: 'emp-anna', plannedLaborHours: 9, plannedLaborHoursToday: 9 },
  ]
  const mechanic = (id: string, name: string, sortOrder: number, targetHoursToday: number | null) => ({
    ...createMockEmployee({ id, name, role: 'MECHANIC', isActive: true, sortOrder }),
    targetHoursToday,
  })
  const resources = {
    mechanics: [
      mechanic('emp-lukas', 'Lukas Hofer', 1, 7.7),
      mechanic('emp-florian', 'Florian', 2, 7.7),
      mechanic('emp-anna', 'Anna', 3, 7.7),
    ],
    bays: [],
  }

  async function setup(page: Page) {
    await page.addInitScript(() => window.localStorage.setItem('workshop-board-view-mode', 'mechanic'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(resources) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: orders }) }),
    )
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
  }

  test('WHEN the board loads THEN a column header shows hours instead of only the card count', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page)
    await expect(page.getByTestId('workload-meter-emp-lukas')).toContainText('5,5 / 7,7 h')
    await expect(page.getByTestId('workload-meter-emp-florian')).toContainText('0 / 7,7 h')
    await expect(page.getByTestId('order-card-labor-hours-o1')).toContainText('3 h Vorgabe')
    await expect(page.getByTestId('order-card-labor-hours-o4')).toContainText('8 h Vorgabe')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1867-board-load-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN planned hours exceed the target THEN the column shows the overload as text', async ({ page }, testInfo) => {
    await setup(page)
    await expect(page.getByTestId('workload-overload-emp-anna')).toContainText('Überlast +1,3 h')
    await expect(page.getByTestId('workload-meter-emp-lukas')).not.toContainText('Überlast')
    await testInfo.attach('aut-1867-board-overload-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the board is opened on a phone THEN the load header fits without page scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await setup(page)
    await expect(page.getByTestId('workload-meter-emp-lukas')).toContainText('5,5 / 7,7 h')
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1867-board-load-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
