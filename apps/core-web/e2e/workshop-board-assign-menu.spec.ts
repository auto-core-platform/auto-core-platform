import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP, workshopOrderAssignAria } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockEmployee } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-1870: the assign menu has labelled groups, marks the current assignment and the card shows the other one. */
test.describe('AUT-1870: Workshop board assign menu', () => {
  const resources = {
    mechanics: [
      createMockEmployee({ id: 'm1', name: 'Lukas Hofer', role: 'MECHANIC', isActive: true, sortOrder: 1 }),
      createMockEmployee({ id: 'm2', name: 'Florian Brandl', role: 'MECHANIC', isActive: true, sortOrder: 2 }),
    ],
    bays: [
      createMockBay({ id: 'b1', name: 'Bühne 1', isActive: true, sortOrder: 1 }),
      createMockBay({ id: 'b2', name: 'Bühne 2', isActive: true, sortOrder: 2 }),
    ],
  }
  const order = {
    id: 'o1',
    orderNumber: 'WO-2026-0001',
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    mechanicId: 'm1',
    bayId: 'b1',
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: '2026-01-15T05:00:00.000Z',
    updatedAt: '2026-01-15T05:00:00.000Z',
  }

  async function setup(page: Page, viewMode: 'mechanic' | 'bay', assignRequests: string[]) {
    await page.addInitScript((mode) => window.localStorage.setItem('workshop-board-view-mode', mode), viewMode)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: resources }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({ json: { data: [order] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), async (route) => {
      assignRequests.push(route.request().postData() ?? '')
      await route.fulfill({ json: { ...order, updatedAt: new Date().toISOString() } })
    })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
  }

  async function openMenu(page: Page) {
    await page.getByTestId('workshop-order-card-o1').getByRole('button', { name: workshopOrderAssignAria(order.orderNumber) }).click()
    await expect(page.getByTestId('assign-group-mechanic')).toBeVisible()
  }

  test('WHEN the menu opens THEN it has two labelled groups and checks the current mechanic and bay; the card shows the bay', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests: string[] = []
    await setup(page, 'mechanic', requests)
    await expect(page.getByTestId('order-card-other-assignment-o1')).toHaveText('Arbeitsplatz: Bühne 1')
    await openMenu(page)
    await expect(page.getByTestId('assign-group-mechanic')).toContainText('Mechaniker')
    await expect(page.getByTestId('assign-group-bay')).toContainText('Arbeitsplatz')
    await expect(page.getByTestId('assign-mechanic-m1')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('assign-mechanic-m2')).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByTestId('assign-bay-b1')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('assign-bay-b2')).toHaveAttribute('aria-checked', 'false')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1870-assign-menu-groups-checked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the current target is selected THEN no request is sent; another target sends one', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests: string[] = []
    await setup(page, 'mechanic', requests)
    await openMenu(page)
    await page.getByTestId('assign-mechanic-m1').click()
    await expect(page.getByTestId('assign-group-mechanic')).toHaveCount(0)
    expect(requests).toEqual([])
    await testInfo.attach('aut-1870-assign-current-no-request-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await openMenu(page)
    await page.getByTestId('assign-bay-b2').click()
    await expect.poll(() => requests.length).toBe(1)
    expect(errors).toEqual([])
  })

  test('WHEN the bay view is open THEN the card shows the mechanic', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, 'bay', [])
    await expect(page.getByTestId('order-card-other-assignment-o1')).toHaveText('Mechaniker: Lukas Hofer')
    // AUT-2522: the bay view carries no "Arbeitsplatz:" text on its cards (the mechanic view keeps it, see above).
    await expect(page.getByTestId('workshop-order-card-o1')).not.toContainText('Arbeitsplatz:')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1870-card-mechanic-hint-bay-view-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the menu opens at 375px THEN groups fit and targets are at least 44px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await setup(page, 'mechanic', [])
    await openMenu(page)
    const box = await page.getByTestId('assign-bay-b2').boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut-1870-assign-menu-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
