import { test, expect } from '@playwright/test'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { createMockEmployee } from './utils/mock-factories'

/** AUT-1862: board card shows task progress, who is clocked in and the pause reason. */
test.describe('Workshop board card progress (AUT-1862)', () => {
  const now = new Date().toISOString()
  const baseOrder = {
    customer: { id: 'c1', type: 'PRIVATE', firstName: 'Max', lastName: 'Muster', companyName: null },
    vehicle: { id: 'v1', make: 'Renault', model: 'Clio', year: 2020, plate: 'W-1' },
    mechanicId: 'm1',
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    createdAt: now,
    updatedAt: now,
  }
  const task = (id: string, title: string, status: string, extra: object = {}) => ({
    id, title, status, mechanicId: null, lineItems: [], ...extra,
  })
  const orders = [
    {
      ...baseOrder, id: 'o1', orderNumber: 'WO-2026-0004', status: 'IN_PROGRESS',
      tasks: [
        task('t1', 'Ölservice', 'DONE'),
        task('t2', 'Klima', 'IN_PROGRESS', { runningSince: '2026-12-07T07:12:00.000Z', runningMechanicName: 'Lukas' }),
      ],
    },
    {
      ...baseOrder, id: 'o2', orderNumber: 'WO-2026-0005', status: 'IN_PROGRESS',
      tasks: [task('t3', 'Bremsen', 'PAUSED', { pauseReason: 'WAITING_PARTS' })],
    },
    { ...baseOrder, id: 'o3', orderNumber: 'WO-2026-0006', status: 'INTAKE', tasks: [] },
  ]

  async function setup(page: import('@playwright/test').Page, boardStatus = 200) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          mechanics: [createMockEmployee({ id: 'm1', name: 'Lukas', role: 'MECHANIC', isActive: true, sortOrder: 1 })],
          bays: [],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      boardStatus === 200
        ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: orders }) })
        : route.fulfill({ status: boardStatus, contentType: 'application/json', body: '{}' }),
    )
  }

  for (const [width, height] of [[1280, 800], [375, 800]] as const) {
    test(`card shows progress, running mechanic and pause reason at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height })
      await setup(page)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

      await expect(page.getByTestId('order-card-progress-count-o1')).toHaveText('1/2 Aufgaben')
      await expect(page.getByTestId('order-card-running-o1')).toContainText('(Lukas)')
      await expect(page.getByTestId('order-card-paused-o2')).toHaveText('Pausiert: wartet auf Teile')
      await expect(page.getByTestId('order-card-progress-o3')).toHaveCount(0)

      const toggle = page.getByTestId('order-card-progress-o1').getByRole('button')
      expect((await toggle.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await toggle.click()
      await expect(page.getByText('Klima')).toBeVisible()
      await page.getByTestId('workshop-order-card-o1').scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-1862-card-progress-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('board load error shows no progress UI', async ({ page }, testInfo) => {
    await setup(page, 500)
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
    await expect(page.getByTestId('order-card-progress-o1')).toHaveCount(0)
    await testInfo.attach('aut-1862-board-error-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
