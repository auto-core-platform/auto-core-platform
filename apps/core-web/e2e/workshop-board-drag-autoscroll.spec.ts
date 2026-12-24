import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-3737: resting on a column near the right edge must not scroll it away from under the pointer. */
test.describe('AUT-3737: Workshop board drag auto-scroll', () => {
  const NAMES = ['Alex Novak', 'Mira Huber', 'Lukas Hofer', 'Jan Gruber', 'Eva Lang', 'Tom Berg']
  const ORDER = {
    id: 'o1',
    orderNumber: 'WO-1',
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    mechanicId: null,
    bayId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }

  async function openBoard(page: Page, width: number) {
    await page.setViewportSize({ width, height: 900 })
    const order = { ...ORDER } as Record<string, unknown>
    const assigned: unknown[] = []
    await page.addInitScript(() => window.localStorage.setItem('workshop-board-view-mode', 'mechanic'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({
        json: {
          mechanics: NAMES.map((name, i) => createMockEmployee({ id: `emp-${i}`, name, role: 'MECHANIC', isActive: true, sortOrder: i + 1 })),
          bays: [],
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) => route.fulfill({ json: { data: [order] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
      const body = route.request().postDataJSON() as { mechanicId: string | null }
      assigned.push(body)
      order.mechanicId = body.mechanicId
      return route.fulfill({ json: { id: ORDER.id, mechanicId: body.mechanicId, bayId: null, updatedAt: new Date().toISOString() } })
    })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
    await expect(page.getByTestId('workshop-order-card-o1')).toBeVisible()
    return assigned
  }

  const scroller = (page: Page) => page.getByTestId('horizontal-scroll-area').getByRole('region')
  const scrollLeftOf = (page: Page) => scroller(page).evaluate((element) => element.scrollLeft)

  async function box(page: Page, testId: string) {
    const bounds = await page.getByTestId(testId).boundingBox()
    if (!bounds) throw new Error(`${testId} is not visible`)
    return bounds
  }

  async function startDrag(page: Page) {
    const card = await box(page, 'workshop-order-card-o1')
    await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2)
    await page.mouse.down()
  }

  /** The right-most mechanic column that shows at least 60px, and the middle of its visible part. */
  async function lastVisibleColumn(page: Page) {
    const view = await scroller(page).boundingBox()
    if (!view) throw new Error('Board scroller is not visible')
    const right = view.x + view.width
    let target = { id: '', x: 0, y: 0 }
    for (let i = 0; i < NAMES.length; i++) {
      const column = await box(page, `board-column-emp-${i}`)
      if (column.x + 60 <= right) {
        target = { id: `emp-${i}`, x: (column.x + Math.min(column.x + column.width, right)) / 2, y: column.y + 80 }
      }
    }
    return target
  }

  for (const width of [1280, 1366, 1440, 1920]) {
    test(`WHEN a card rests 1 s on the last visible column at ${width}px THEN that column is highlighted and gets the card`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const assigned = await openBoard(page, width)
      const target = await lastVisibleColumn(page)
      const column = page.getByTestId(`board-column-${target.id}`)

      await startDrag(page)
      await page.mouse.move(target.x, target.y, { steps: 12 })
      await page.waitForTimeout(1000)
      expect(await scrollLeftOf(page)).toBe(0)
      await expect(column).toHaveClass(/border-muted-foreground\/60/)
      await testInfo.attach(`aut-3737-hold-highlight-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      const request = page.waitForRequest((r) => r.url().includes('/api/workshop/board/assign') && r.method() === 'PATCH')
      await page.mouse.up()
      expect((await request).postDataJSON()).toEqual({ orderId: 'o1', mechanicId: target.id, expectedMechanicId: null })
      await expect(column.getByTestId('workshop-order-card-o1')).toBeVisible()
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: `WO-1 → ${NAMES[Number(target.id.slice(4))]}` })).toHaveCSS('opacity', '1')
      expect(assigned).toHaveLength(1)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-3737-dropped-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN a card is held at the right edge THEN the board scrolls slowly and an off-screen column gets the card', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openBoard(page, 1280)
    const view = await scroller(page).boundingBox()
    if (!view) throw new Error('Board scroller is not visible')
    const target = page.getByTestId('board-column-emp-4')
    expect((await box(page, 'board-column-emp-4')).x).toBeGreaterThan(view.x + view.width)

    await startDrag(page)
    const y = (await box(page, 'board-column-emp-0')).y + 80
    await page.mouse.move(view.x + view.width - 5, y, { steps: 12 })
    // Slow: after half a second less than two 304px columns have passed.
    await page.waitForTimeout(500)
    expect(await scrollLeftOf(page)).toBeLessThan(600)
    await expect.poll(async () => (await box(page, 'board-column-emp-4')).x, { intervals: [50] }).toBeLessThan(view.x + view.width - 200)

    // Leaving the edge stops the scrolling, so the column stays under the pointer.
    const found = await box(page, 'board-column-emp-4')
    const x = Math.min(found.x + found.width / 2, view.x + view.width - 100)
    await page.mouse.move(x, y, { steps: 6 })
    await expect(target).toHaveClass(/border-muted-foreground\/60/)
    const request = page.waitForRequest((r) => r.url().includes('/api/workshop/board/assign') && r.method() === 'PATCH')
    await page.mouse.up()
    expect((await request).postDataJSON()).toEqual({ orderId: 'o1', mechanicId: 'emp-4', expectedMechanicId: null })
    await expect(target.getByTestId('workshop-order-card-o1')).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('aut-3737-offscreen-column-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a card is released outside every column THEN the assignment stays unchanged', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const assigned = await openBoard(page, 1440)

    await startDrag(page)
    const column = await box(page, 'board-column-emp-0')
    await page.mouse.move(column.x + column.width / 2, column.y + 80, { steps: 12 })
    const heading = await page.getByRole('heading', { name: DE_WORKSHOP.board.title }).boundingBox()
    if (!heading) throw new Error('Board heading is not visible')
    await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2, { steps: 12 })
    await page.mouse.up()

    await expect(page.getByTestId('board-column-unassigned').getByTestId('workshop-order-card-o1')).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    expect(assigned).toEqual([])
    expect(errors).toEqual([])
    await testInfo.attach('aut-3737-dropped-outside-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
