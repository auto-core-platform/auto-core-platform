import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

const search = DE_WORKSHOP.board.search
const DAY_MS = 86_400_000

function order(id: string, orderNumber: string, status: string) {
  const plannedEnd = Date.now() - 45 * DAY_MS
  return {
    id,
    orderNumber,
    status,
    customer: { id: `c-${id}`, type: 'PRIVATE', firstName: 'Anna', lastName: 'Huber', companyName: null },
    vehicle: { id: `v-${id}`, make: 'Renault', model: 'Clio', year: 2021, plate: `W-${id}` },
    mechanicId: 'mech-1',
    bayId: 'bay-1',
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    scheduledStartAt: new Date(plannedEnd - 7_200_000).toISOString(),
    scheduledEndAt: new Date(plannedEnd).toISOString(),
    createdAt: new Date(plannedEnd).toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

/** Like the API: finished orders are only sent to the status view (`includeDone`). */
async function openBoard(page: Page, open: ReturnType<typeof order>[]) {
  const errors = trackErrors(page)
  const done = [order('done', 'WO-2026-0002', 'COMPLETED'), order('invoiced', 'WO-2026-0003', 'INVOICED')]
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  for (const url of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(url), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(
      json({
        mechanics: [{ id: 'mech-1', name: 'Alex Novak', role: 'MECHANIC', isActive: true, sortOrder: 1 }],
        bays: [{ id: 'bay-1', name: 'Bay 01', isActive: true, sortOrder: 1 }],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) => {
    const includeDone = new URL(route.request().url()).searchParams.get('includeDone') === 'true'
    return route.fulfill(json({ data: includeDone ? [...open, ...done] : open, completed: [] }))
  })
  await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board?view=status')
  await expect(page.getByTestId('workshop-order-card-done')).toBeVisible()
  return errors
}

const card = (page: Page, id: string) => page.getByTestId(`workshop-order-card-${id}`)

async function expectFinishedCardsNotOverdue(page: Page) {
  for (const id of ['done', 'invoiced']) {
    await expect(card(page, id).getByTestId('order-done-since')).toHaveText(/^fertig seit /)
    await expect(card(page, id)).not.toContainText('Überfällig')
  }
}

test.describe('Workshop board overdue and finished orders', () => {
  test('WHEN an order is finished or invoiced THEN its card shows "fertig seit" instead of "Überfällig"', async ({ page }, testInfo) => {
    const errors = await openBoard(page, [order('open', 'WO-2026-0001', 'IN_PROGRESS')])
    await expectFinishedCardsNotOverdue(page)
    await expect(card(page, 'open')).toContainText('Überfällig seit 45 Tg.')
    // The "Fertig" lane is off-screen at 1280px: shoot the lane itself so both finished cards are in the image.
    const doneLane = page.getByTestId('board-column-done')
    await doneLane.scrollIntoViewIfNeeded()
    await testInfo.attach('board-finished-done-since-de-1280', { body: await doneLane.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN "Überfällig" is pressed THEN all three views count the same open order', async ({ page }, testInfo) => {
    const errors = await openBoard(page, [order('open', 'WO-2026-0001', 'IN_PROGRESS')])
    await page.getByRole('button', { name: search.overdue }).click()
    const views = [
      ['status', DE_WORKSHOP.board.viewMode.byStatus],
      ['mechanic', DE_WORKSHOP.board.viewMode.byMechanic],
      ['bay', DE_WORKSHOP.board.viewMode.byBay],
    ] as const
    for (const [view, label] of views) {
      await page.getByRole('radio', { name: label }).click()
      await expect(page).toHaveURL(new RegExp(`view=${view}`))
      await expect(page.getByTestId('board-search-result')).toHaveText('1 Treffer')
      await expect(card(page, 'open')).toBeVisible()
      for (const id of ['done', 'invoiced']) await expect(card(page, id)).toHaveCount(0)
      await testInfo.attach(`board-overdue-count-${view}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    }
    expect(errors).toEqual([])
  })

  test('WHEN only finished orders are late THEN "Überfällig" finds nothing (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = await openBoard(page, [])
    await expectFinishedCardsNotOverdue(page)
    await page.getByRole('button', { name: search.overdue }).click()
    await expect(page.getByTestId('board-search-result')).toHaveText(search.noMatches)
    for (const id of ['done', 'invoiced']) await expect(card(page, id)).toHaveCount(0)
    await expectNoPageScroll(page)
    await testInfo.attach('board-overdue-none-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
