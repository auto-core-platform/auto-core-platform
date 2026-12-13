import { test, expect } from '@playwright/test'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-1872: dropping a card back into its own column sends no request and shows no toast. */
test.describe('AUT-1872: Workshop board drop in own column', () => {
  const MECHANIC_ID = 'emp-own'
  const order = {
    id: 'o1',
    orderNumber: 'WO-1',
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    mechanicId: MECHANIC_ID,
    bayId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }

  test('WHEN a card is dropped in its own column THEN no assign request and no toast', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const assignRequests: string[] = []
    await page.addInitScript(() => window.localStorage.setItem('workshop-board-view-mode', 'mechanic'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({
        json: { mechanics: [createMockEmployee({ id: MECHANIC_ID, name: 'Alex Novak', role: 'MECHANIC', isActive: true, sortOrder: 1 })], bays: [] },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({ json: { data: [order] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
      assignRequests.push(route.request().method())
      return route.fulfill({ json: { id: order.id, mechanicId: MECHANIC_ID, bayId: null, updatedAt: new Date().toISOString() } })
    })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const column = page.getByTestId(`board-column-${MECHANIC_ID}`)
    const card = column.getByTestId('workshop-order-card-o1')
    await expect(card).toBeVisible()
    const cardBox = await card.boundingBox()
    const columnBox = await column.boundingBox()
    if (!cardBox || !columnBox) throw new Error('Expected card and column to be visible')

    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(columnBox.x + columnBox.width / 2, columnBox.y + 80, { steps: 12 })
    await page.mouse.up()

    await expect(column.getByTestId('workshop-order-card-o1')).toBeVisible()
    await expect(page.getByText('Mechaniker zugewiesen')).toHaveCount(0)
    await page.waitForTimeout(500)
    expect(assignRequests).toEqual([])
    expect(errors).toEqual([])
    await testInfo.attach('aut-1872-drop-own-column-de', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
