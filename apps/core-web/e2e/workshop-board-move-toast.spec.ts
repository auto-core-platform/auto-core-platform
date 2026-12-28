import { test, expect, type Locator, type Page } from '@playwright/test'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-2462: the move toast names the mechanic or bay (never an id), also after undo. */
const MECHANIC_ID = 'a071ec16-7aa7-4399-9a2c-77de9789ebff'
const BAY_ID = '5b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8'
const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const now = new Date().toISOString()

function makeOrder(mechanicId: string | null, bayId: string | null) {
  return {
    id: 'o1',
    orderNumber: 'WO-2026-0058',
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    mechanicId,
    bayId,
    createdAt: now,
    updatedAt: now,
  }
}

async function setupBoard(page: Page, viewMode: 'mechanic' | 'bay', order: ReturnType<typeof makeOrder>) {
  const patches: Array<Record<string, unknown>> = []
  // Stateful board: the refetch after every PATCH returns the moved order, like the real server.
  const boardOrder = { ...order }
  await page.addInitScript((mode) => window.localStorage.setItem('workshop-board-view-mode', mode), viewMode)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({
      json: {
        mechanics: [createMockEmployee({ id: MECHANIC_ID, name: 'Florian Brandl', role: 'MECHANIC', isActive: true, sortOrder: 1 })],
        bays: [{ id: BAY_ID, name: 'Hebebühne 1', isActive: true, sortOrder: 1 }],
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
    route.fulfill({ json: { data: [boardOrder] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    patches.push(body)
    if ('mechanicId' in body) boardOrder.mechanicId = body.mechanicId as string | null
    if ('bayId' in body) boardOrder.bayId = body.bayId as string | null
    return route.fulfill({
      json: { id: boardOrder.id, mechanicId: boardOrder.mechanicId, bayId: boardOrder.bayId, updatedAt: new Date().toISOString() },
    })
  })
  await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
  return patches
}

async function dragCardToColumn(page: Page, columnTestId: string) {
  const card = page.getByTestId('workshop-order-card-o1')
  await expect(card).toBeVisible()
  const cardBox = await card.boundingBox()
  const columnBox = await page.getByTestId(columnTestId).boundingBox()
  if (!cardBox || !columnBox) throw new Error('Expected card and column to be visible')
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(columnBox.x + columnBox.width / 2, columnBox.y + 80, { steps: 12 })
  await page.mouse.up()
}

/** Sonner fades toasts in; a screenshot taken earlier shows them half transparent. */
async function expectToastFullyShown(toast: Locator) {
  await expect(toast).toBeVisible()
  await expect(toast).toHaveAttribute('data-mounted', 'true')
  await expect(toast).toHaveCSS('opacity', '1')
}

test.describe('AUT-2462: workshop board move toast names the target', () => {
  test('WHEN an order is dragged to a mechanic column THEN the toast reads "WO → mechanic name" with undo', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setupBoard(page, 'mechanic', makeOrder(null, null))
    await dragCardToColumn(page, `board-column-${MECHANIC_ID}`)

    const toast = page.locator('[data-sonner-toast]').first()
    await expect(toast).toContainText('WO-2026-0058 → Florian Brandl')
    await expect(page.getByTestId(`board-column-${MECHANIC_ID}`).getByTestId('workshop-order-card-o1')).toBeVisible()
    await expect(toast).toContainText('Rückgängig')
    await expect(toast).not.toContainText(UUID_PATTERN)
    await expectToastFullyShown(toast)
    await testInfo.attach('board-move-toast-mechanic-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN an order is dragged to a bay column THEN the toast shows the bay name', async ({ page }, testInfo) => {
    await setupBoard(page, 'bay', makeOrder(null, null))
    await dragCardToColumn(page, `board-column-${BAY_ID}`)

    const toast = page.locator('[data-sonner-toast]').first()
    await expect(toast).toContainText('WO-2026-0058 → Hebebühne 1')
    await expect(toast).not.toContainText(UUID_PATTERN)
    await expectToastFullyShown(toast)
    await testInfo.attach('board-move-toast-bay-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN an order is dragged to "Nicht zugewiesen" THEN the toast reads "WO → Nicht zugewiesen"', async ({ page }, testInfo) => {
    await setupBoard(page, 'mechanic', makeOrder(MECHANIC_ID, null))
    await dragCardToColumn(page, 'board-column-unassigned')

    const toast = page.locator('[data-sonner-toast]').first()
    await expect(toast).toContainText('WO-2026-0058 → Nicht zugewiesen')
    await expectToastFullyShown(toast)
    await testInfo.attach('board-move-toast-unassigned-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN "Rückgängig" is clicked THEN the order returns and the undo toast shows no id', async ({ page }, testInfo) => {
    const patches = await setupBoard(page, 'mechanic', makeOrder(null, null))
    await dragCardToColumn(page, `board-column-${MECHANIC_ID}`)
    const moved = page.locator('[data-sonner-toast]').filter({ hasText: 'WO-2026-0058 → Florian Brandl' })
    await expect(moved).toBeVisible()
    await expect(page.getByTestId(`board-column-${MECHANIC_ID}`).getByTestId('workshop-order-card-o1')).toBeVisible()
    await moved.getByRole('button', { name: 'Rückgängig' }).click()

    await expect.poll(() => patches).toEqual([
      { orderId: 'o1', mechanicId: MECHANIC_ID, expectedMechanicId: null },
      { orderId: 'o1', mechanicId: null, expectedMechanicId: MECHANIC_ID },
    ])
    await expect(page.getByTestId('board-column-unassigned').getByTestId('workshop-order-card-o1')).toBeVisible()
    await expect(page.getByTestId(`board-column-${MECHANIC_ID}`).getByTestId('workshop-order-card-o1')).toHaveCount(0)
    const undoToast = page.locator('[data-sonner-toast]').filter({ hasText: 'Mechanikerzuweisung entfernt' })
    await expect(moved).toHaveCount(0)
    await expectToastFullyShown(undoToast)
    for (const text of await page.locator('[data-sonner-toast]').allInnerTexts()) expect(text).not.toMatch(UUID_PATTERN)
    await testInfo.attach('board-move-toast-undone-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

/** AUT-3754: a mechanic may take two appointments at once, but the board says so. */
test.describe('AUT-3754: workshop board mechanic double booking', () => {
  const slot = (from: number, to: number) => ({
    scheduledStartAt: `2031-03-03T${String(from).padStart(2, '0')}:00:00.000Z`,
    scheduledEndAt: `2031-03-03T${String(to).padStart(2, '0')}:00:00.000Z`,
  })

  async function setupAppointments(page: Page, second: { from: number; to: number }, overlapping: boolean) {
    await page.setViewportSize({ width: 375, height: 812 })
    const first = { ...makeOrder(MECHANIC_ID, null), id: 'o1', orderNumber: 'WO-2026-0076', status: 'SCHEDULED', ...slot(8, 14) }
    const next = { ...makeOrder(null, null), id: 'o2', orderNumber: 'WO-2026-0077', status: 'SCHEDULED', ...slot(second.from, second.to) }
    await setupBoard(page, 'mechanic', first)
    let assigned = false
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({
        json: {
          data: [
            { ...first, mechanicOverlap: assigned && overlapping },
            { ...next, mechanicId: assigned ? MECHANIC_ID : null, mechanicOverlap: assigned && overlapping },
          ],
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
      assigned = true
      const mechanicOverlaps = overlapping
        ? [{ orderNumber: first.orderNumber, startAt: first.scheduledStartAt, endAt: first.scheduledEndAt }]
        : []
      return route.fulfill({ json: { id: 'o2', mechanicId: MECHANIC_ID, mechanicOverlaps } })
    })
    await page.reload()
    const card = page.getByTestId('workshop-order-card-o2')
    await card.getByRole('button', { name: /WO-2026-0077.*zuweisen|zuweisen.*WO-2026-0077/i }).click()
    await page.getByTestId(`assign-mechanic-${MECHANIC_ID}`).click()
    await expect(page.getByTestId(`board-column-${MECHANIC_ID}`).getByTestId('workshop-order-card-o2')).toBeVisible()
  }

  test('WHEN two overlapping appointments get one mechanic THEN the toast names the other one and both cards are marked', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setupAppointments(page, { from: 8, to: 13 }, true)

    const toast = page.locator('[data-sonner-toast]').first()
    await expect(toast).toContainText('Überschneidet sich mit WO-2026-0076 (03.03. 09:00–15:00 Uhr)')
    await expect(toast.getByRole('button', { name: 'Rückgängig' })).toBeVisible()
    await expect(page.getByTestId('workshop-order-card-o1')).toContainText('Zeit doppelt')
    await expect(page.getByTestId('workshop-order-card-o2')).toContainText('Zeit doppelt')
    await page.getByTestId('workshop-order-card-o2').scrollIntoViewIfNeeded()
    await expectToastFullyShown(toast)
    await testInfo.attach('board-double-booking-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN two back-to-back appointments get one mechanic THEN neither toast nor card mentions an overlap', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setupAppointments(page, { from: 14, to: 16 }, false)

    const toast = page.locator('[data-sonner-toast]').first()
    await expect(toast).toContainText('WO-2026-0077 → Florian Brandl')
    await expect(toast).not.toContainText('Überschneidet')
    await expect(page.getByText('Zeit doppelt')).toHaveCount(0)
    await expectToastFullyShown(toast)
    await testInfo.attach('board-back-to-back-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
