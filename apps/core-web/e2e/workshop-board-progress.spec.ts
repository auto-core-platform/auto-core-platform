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
    {
      ...baseOrder, id: 'o4', orderNumber: 'WO-2026-0007', status: 'IN_PROGRESS',
      tasks: [task('t4', 'Auspuff', 'PAUSED', { pauseReason: 'OTHER', pauseNote: 'Bühne belegt' })],
    },
    { ...baseOrder, id: 'o3', orderNumber: 'WO-2026-0006', status: 'INTAKE', tasks: [] },
  ]

  async function setup(page: import('@playwright/test').Page) {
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
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: orders }) }),
    )
  }

  for (const [width, height] of [[375, 800]] as const) {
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
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('card shows the note of a "Sonstiges" pause (AUT-1501)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    await setup(page)
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    await expect(page.getByTestId('order-card-paused-o4')).toHaveText('Pausiert: Sonstiges: Bühne belegt')
    await page.getByTestId('order-card-progress-o4').getByRole('button').click()
    await expect(page.getByTestId('workshop-order-card-o4').getByText('Auspuff')).toBeVisible()
    await expect(page.getByTestId('workshop-order-card-o4').getByText('Pausiert', { exact: true })).toBeVisible()
    await page.getByTestId('workshop-order-card-o4').scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1501-board-pause-note-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
