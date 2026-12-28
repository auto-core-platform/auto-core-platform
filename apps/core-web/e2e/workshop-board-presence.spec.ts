import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP, workshopOrderAssignAria } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/** AUT-1868: the board column header shows today's presence; assigning to an absent mechanic shows a hint. */
test.describe('AUT-1868: Workshop board presence', () => {
  test.use({ timezoneId: 'Europe/Vienna' })

  const absent = { presenceStatus: 'NOT_PRESENT', presentSince: null, leaveUntil: null }
  const mechanic = (id: string, name: string, presence: Record<string, unknown>, sortOrder: number) => ({
    ...createMockEmployee({ id, name, role: 'MECHANIC', isActive: true, sortOrder }),
    targetHoursOnDay: 8,
    ...presence,
  })
  // Fixed winter fixtures: 06:02 UTC is 07:02 in Vienna (CET). The page clock is pinned to the same winter, so the
  // running year of the leave end does not depend on when the test runs.
  const resources = {
    mechanics: [
      mechanic('m-in', 'Anna In', { presenceStatus: 'PRESENT', presentSince: '2026-01-15T06:02:00.000Z', leaveUntil: null }, 1),
      mechanic('m-break', 'Ben Pause', { presenceStatus: 'PAUSED', presentSince: '2026-01-15T05:00:00.000Z', leaveUntil: null }, 2),
      mechanic('m-late', 'Cem Spaet', absent, 3),
      mechanic('m-leave', 'Dora Huber', { presenceStatus: 'ON_LEAVE', presentSince: null, leaveUntil: '2026-12-12' }, 4),
    ],
    bays: [],
  }
  const order = {
    id: 'o1',
    orderNumber: 'WO-1',
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    mechanicId: null,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: '2026-01-15T05:00:00.000Z',
    updatedAt: '2026-01-15T05:00:00.000Z',
  }

  // The board reloads after an assign: the mock answers with the new state so the card sits in the chosen column.
  let assignedMechanicId: string | null = null

  async function setup(page: Page) {
    assignedMechanicId = null
    await page.clock.setFixedTime(new Date('2026-12-10T08:00:00.000Z'))
    await page.addInitScript(() => window.localStorage.setItem('workshop-board-view-mode', 'mechanic'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: resources }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({ json: { data: [{ ...order, mechanicId: assignedMechanicId }] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), async (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, string>
      assignedMechanicId = body['mechanicId'] ?? null
      await route.fulfill({
        json: { id: body['orderId'], mechanicId: body['mechanicId'] ?? null, bayId: null, updatedAt: new Date().toISOString() },
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/reassign'), (route) =>
      route.fulfill({ json: { mechanicName: 'Dora Huber', leaveUntil: '2026-12-12', orders: [], candidates: [] } }),
    )
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
  }

  test('WHEN the board opens THEN each mechanic column shows its presence status', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page)
    await expect(page.getByTestId('board-column-m-in').getByTestId('board-column-presence')).toHaveText('da seit 07:02')
    await expect(page.getByTestId('board-column-m-break').getByTestId('board-column-presence')).toHaveText('Pause')
    await expect(page.getByTestId('board-column-m-late').getByTestId('board-column-presence')).toHaveText('noch nicht da')
    const leave = page.getByTestId('board-column-m-leave').getByTestId('board-column-presence')
    await expect(leave).toHaveText('Abwesend bis 12.12.')
    await expect(leave).toHaveAttribute('data-presence', 'ON_LEAVE')
    await expect(page.getByTestId('board-column-unassigned').getByTestId('board-column-presence')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-1868-presence-headers-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    // At 1280px the leave column sits right of the fold: scroll it in so its red status and dimming are on the image.
    await page.getByTestId('board-column-m-leave').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('board-column-m-leave')).toBeInViewport({ ratio: 1 })
    await testInfo.attach('aut-1868-presence-leave-column-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN an order is assigned to a mechanic on leave THEN a hint names the absence', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page)
    await page.getByTestId('workshop-order-card-o1').getByRole('button', { name: workshopOrderAssignAria('WO-1') }).click()
    await page.getByTestId('assign-mechanic-m-leave').click()
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Dora Huber: Abwesend bis 12.12. – zugewiesen' })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await page.getByTestId('board-column-m-leave').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('board-column-m-leave')).toContainText('WO-1')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1868-assign-absent-hint-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN an order is assigned to a present mechanic THEN only the normal success toast shows', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page)
    await page.getByTestId('workshop-order-card-o1').getByRole('button', { name: workshopOrderAssignAria('WO-1') }).click()
    await page.getByTestId('assign-mechanic-m-in').click()
    await expect(page.getByTestId('board-column-m-in')).toContainText('WO-1')
    await expect(page.getByText('ist abwesend')).toHaveCount(0)
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'WO-1 → Anna In' })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1868-assign-present-no-hint-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the board is opened at 375px THEN the presence status fits without page scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    await setup(page)
    await expect(page.getByTestId('board-column-m-leave').getByTestId('board-column-presence')).toBeVisible()
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await testInfo.attach('aut-1868-presence-headers-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    const leave = page.getByTestId('board-column-m-leave')
    await leave.scrollIntoViewIfNeeded()
    await expect(leave.getByTestId('board-column-presence')).toHaveText('Abwesend bis 12.12.')
    await expect(leave).toBeInViewport()
    await testInfo.attach('aut-3751-absent-column-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN three orders of an absent mechanic are reassigned at once THEN one undo brings all back', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    await setup(page)
    // Later routes win: a stateful board with three orders on the mechanic on leave.
    const ids = ['o1', 'o2', 'o3']
    const mechanicByOrder = new Map(ids.map((id) => [id, 'm-leave']))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({
        json: { data: ids.map((id, i) => ({ ...order, id, orderNumber: `WO-${i + 1}`, mechanicId: mechanicByOrder.get(id) })) },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/reassign'), async (route) => {
      if (route.request().method() === 'POST') {
        const { moves } = route.request().postDataJSON() as { moves: { orderId: string; mechanicId: string }[] }
        for (const move of moves) mechanicByOrder.set(move.orderId, move.mechanicId)
        await route.fulfill({ status: 201, json: { moved: moves.length } })
        return
      }
      await route.fulfill({
        json: {
          mechanicName: 'Dora Huber',
          leaveUntil: '2026-12-12',
          orders: ids
            .filter((id) => mechanicByOrder.get(id) === 'm-leave')
            .map((id) => ({
              orderId: id,
              orderNumber: `WO-${id.slice(1)}`,
              plate: 'SK-1',
              scheduledStartAt: null,
              hours: 2,
              runningTime: false,
              suggestedMechanicId: 'm-in',
            })),
          candidates: [
            { id: 'm-in', name: 'Anna In', present: true, freeHours: 6 },
            { id: 'm-break', name: 'Ben Pause', present: true, freeHours: 3 },
          ],
        },
      })
    })
    await page.reload()

    const leave = page.getByTestId('board-column-m-leave')
    await leave.getByRole('button', { name: '3 Aufträge umverteilen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Aufträge von Dora Huber' })
    await expect(dialog.getByTestId('board-reassign-row')).toHaveCount(3)
    await dialog.getByLabel('Mechaniker für WO-2').selectOption('m-break')
    await expectNoPageScroll(page)
    await testInfo.attach('aut-3753-reassign-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: '3 umverteilen' }).click()

    await expect(page.getByTestId('board-column-m-in')).toContainText('WO-1')
    await expect(page.getByTestId('board-column-m-break')).toContainText('WO-2')
    await expect(leave.getByTestId('board-lane-count')).toHaveText('0')
    await page.locator('[data-sonner-toast]').getByRole('button', { name: 'Rückgängig' }).click()

    await expect(leave.getByTestId('board-lane-count')).toHaveText('3')
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Umverteilung rückgängig' })).toBeVisible()
    await leave.scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await testInfo.attach('aut-3753-reassign-undone-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a card is dragged to a mechanic on leave and Rückgängig is clicked THEN it is unassigned again', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    const errors = trackErrors(page)
    await setup(page)
    const card = page.getByTestId('workshop-order-card-o1')
    await expect(card).toBeVisible()
    const cardBox = await card.boundingBox()
    const columnBox = await page.getByTestId('board-column-m-leave').boundingBox()
    if (!cardBox || !columnBox) throw new Error('Expected card and column to be visible')
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(columnBox.x + columnBox.width / 2, columnBox.y + 80, { steps: 12 })
    await page.mouse.up()
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Dora Huber: Abwesend bis 12.12. – zugewiesen' })
    await toast.getByRole('button', { name: 'Rückgängig' }).click()
    await expect(page.getByTestId('board-column-unassigned').getByTestId('workshop-order-card-o1')).toBeVisible()
    expect(assignedMechanicId).toBeNull()
    expect(errors).toEqual([])
    await testInfo.attach('aut-3752-undo-absent-assign-de-1600', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the assign menu is opened at 375px THEN present mechanics come first with absence and free hours', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    await setup(page)
    await page.getByTestId('workshop-order-card-o1').getByRole('button', { name: workshopOrderAssignAria('WO-1') }).click()
    const entries = page.getByTestId('assign-group-mechanic').getByRole('menuitemcheckbox')
    await expect(entries).toHaveText([
      'Anna In8 h frei',
      'Ben Pause8 h frei',
      'Cem Spaetnoch nicht da · 8 h frei',
      'Dora HuberAbwesend bis 12.12.',
    ])
    await expect(entries.last()).toBeInViewport({ ratio: 1 })
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await testInfo.attach('aut-3752-assign-menu-absence-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
