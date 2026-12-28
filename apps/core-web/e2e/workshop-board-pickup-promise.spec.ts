import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'

/** AUT-3739: the promised pickup is on the board card, and a missed promise counts as overdue. */
test.describe('Workshop board promised pickup (AUT-3739)', () => {
  // The browser clock is fixed, so "today" and the delays do not depend on when CI runs. 10:30 in Vienna.
  const NOW = new Date('2026-12-07T09:30:00.000Z')
  const at = (minutesFromNow: number) => new Date(NOW.getTime() + minutesFromNow * 60_000).toISOString()

  const baseOrder = {
    customer: { id: 'c1', type: 'PRIVATE', firstName: 'Max', lastName: 'Muster', companyName: null },
    vehicle: { id: 'v1', make: 'Renault', model: 'Clio', year: 2020, plate: 'W-1' },
    mechanicId: null,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    scheduledStartAt: null,
    scheduledEndAt: null,
    createdAt: at(-600),
    updatedAt: at(-600),
  }
  const order = (id: string, pickupPromisedAt: string | null, status = 'INTAKE') => ({
    ...baseOrder, id, orderNumber: `WO-2026-${id}`, status, pickupPromisedAt,
  })
  const completed = [
    {
      id: 'done', orderNumber: 'WO-2026-done', customer: baseOrder.customer, vehicle: baseOrder.vehicle,
      completedAt: at(-10), pickupPromisedAt: at(-90),
    },
  ]

  async function open(page: Page, board: { status?: number; data?: object[]; completed?: object[] }) {
    const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
    await page.clock.setFixedTime(NOW)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill(json({ mechanics: [], bays: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill(json({ data: board.data ?? [], completed: board.completed ?? [] }, board.status)),
    )
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
  }

  for (const [width, height] of [[375, 800], [1280, 900]] as const) {
    test(`missed promise is marked, filtered and not shown for finished cars at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height })
      await open(page, { data: [order('none', null), order('ahead', at(330)), order('late', at(-90))], completed })

      const late = page.getByTestId('workshop-order-card-late')
      await expect(late.getByTestId('order-pickup-promise')).toHaveText('Abholung 09:00')
      await expect(late.getByTestId('order-promise-overdue')).toHaveText('Zusage seit 1 Std. überschritten')
      const ahead = page.getByTestId('workshop-order-card-ahead')
      await expect(ahead.getByTestId('order-pickup-promise')).toHaveText('Abholung 16:00')
      await expect(ahead.getByTestId('order-promise-overdue')).toHaveCount(0)
      await expect(page.getByTestId('workshop-order-card-none').getByTestId('order-pickup-promise')).toHaveCount(0)

      // Without an appointment the cards follow the promise: late, ahead, then no promise.
      const ids = await page.locator('[data-testid^="workshop-order-card-"]').evaluateAll((cards) =>
        cards.map((card) => card.getAttribute('data-testid')),
      )
      expect(ids).toEqual(['late', 'ahead', 'none'].map((id) => `workshop-order-card-${id}`))

      const finished = page.getByTestId('board-completed-card-done')
      await expect(finished.getByTestId('order-pickup-promise')).toHaveText('Abholung 09:00')
      await expect(finished.getByTestId('order-promise-overdue')).toHaveCount(0)
      await late.evaluate((card) => card.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`board-pickup-promise-cards-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await finished.scrollIntoViewIfNeeded()
      await testInfo.attach(`board-pickup-promise-finished-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: new RegExp(`^${DE_WORKSHOP.board.search.overdue} \\d+$`) }).click()
      await expect(late).toBeVisible()
      await expect(ahead).toHaveCount(0)
      await expect(page.getByTestId('workshop-order-card-none')).toHaveCount(0)
      await late.evaluate((card) => card.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`board-pickup-promise-overdue-filter-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('without a promise no pickup line shows and the overdue filter finds nothing', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await open(page, { data: [order('none', null)] })
    await expect(page.getByTestId('workshop-order-card-none')).toBeVisible()
    await expect(page.getByTestId('order-pickup-promise')).toHaveCount(0)

    await page.getByRole('button', { name: new RegExp(`^${DE_WORKSHOP.board.search.overdue} \\d+$`) }).click()

    await expect(page.getByTestId('workshop-order-card-none')).toHaveCount(0)
    await testInfo.attach('board-pickup-promise-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a failed board load shows the retry state instead of cards', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await open(page, { status: 500 })

    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('order-pickup-promise')).toHaveCount(0)
    await testInfo.attach('board-pickup-promise-load-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
