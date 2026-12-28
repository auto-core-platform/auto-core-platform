import { test, expect } from '@playwright/test'
import { DE_WORKSHOP, workshopOrderAssignAria } from './helpers/de-workshop'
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

      await expect(page.getByTestId('order-card-progress-count-o1')).toHaveText('Ölservice+1 · 1/2')
      await expect(page.getByTestId('order-card-running-o1')).toContainText('(Lukas)')
      await expect(page.getByTestId('order-card-paused-o2')).toHaveText('Pausiert: wartet auf Teile')
      await expect(page.getByTestId('order-card-progress-o3')).toHaveCount(0)

      const toggle = page.getByTestId('order-card-progress-o1').getByRole('button')
      expect((await toggle.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await toggle.click()
      await expect(page.getByRole('listitem').filter({ hasText: 'Klima' })).toBeVisible()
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
    await expect(page.getByTestId('workshop-order-card-o4').getByRole('listitem').filter({ hasText: 'Auspuff' })).toBeVisible()
    await expect(page.getByTestId('workshop-order-card-o4').getByText('Pausiert', { exact: true })).toBeVisible()
    await page.getByTestId('workshop-order-card-o4').scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1501-board-pause-note-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})

/** AUT-3741: the card says what to do without a click and does not grow for it. */
test.describe('Workshop board card work line (AUT-3741)', () => {
  const now = new Date().toISOString()
  const order = (id: string, extra: object = {}) => ({
    id,
    orderNumber: `WO-2026-00${id}`,
    status: 'INTAKE',
    customer: { id: 'c1', type: 'PRIVATE', firstName: 'Eva', lastName: 'Berger', companyName: null },
    vehicle: { id: 'v1', make: 'Opel', model: 'Astra', year: 2019, plate: 'W-10148T' },
    mechanicId: null,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: now,
    updatedAt: now,
    ...extra,
  })
  const work = (...titles: string[]) =>
    titles.map((title, i) => ({ id: `${title}-${i}`, title, status: 'NOT_STARTED', mechanicId: null, lineItems: [] }))
  const concern = 'Geräusch vorne links beim Bremsen, vor allem morgens und bei Nässe'
  // Pairs differ only in what is under test: 11/12 marks, 13/14 concern, 15/13 priority.
  const orders = [
    order('11', { tasks: work('Ölservice'), isWarranty: true, purpose: 'STOCK_PREP', customer: null }),
    order('12', { tasks: work('Ölservice und Inspektion laut Herstellervorgabe', 'Klima', 'Bremsen'), customer: null }),
    order('13', { reportedIssue: concern }),
    order('14'),
    order('15', { reportedIssue: concern, priority: 'URGENT' }),
  ]

  test('one, three and no works are readable on one line without growing the card at 375px and 1280px', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    const mechanic = createMockEmployee({ id: 'm1', name: 'Lukas', role: 'MECHANIC', isActive: true, sortOrder: 1 })
    for (const [path, body] of [
      ['/api/me/sites', []],
      ['/api/saved-views', []],
      ['/api/workshop/resources', { mechanics: [mechanic], bays: [] }],
      ['/api/workshop/board/active', { data: orders }],
    ] as const) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
    }
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const marked = page.getByTestId('workshop-order-card-11')
    const box = async (testId: string) => (await page.getByTestId(testId).boundingBox())!
    const height = async (testId: string) => Math.round((await box(testId)).height)

    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(page.getByTestId('order-card-progress-count-11')).toHaveText('Ölservice· 0/1')
      await expect(page.getByTestId('order-card-progress-count-12')).toContainText('+2 · 0/3')
      await expect(page.getByTestId('order-card-concern-13')).toHaveText(concern)
      await expect(marked.getByText(DE_WORKSHOP.orderCard.warrantyMark, { exact: true })).toBeVisible()
      await expect(marked.getByText(DE_WORKSHOP.orderCard.stockPrepMark, { exact: true })).toBeVisible()
      for (const id of ['11', '12', '13', '14', '15']) {
        await expect(page.getByTestId(`workshop-order-card-${id}`).getByRole('button', { name: workshopOrderAssignAria(`WO-2026-00${id}`) })).toBeVisible()
      }

      // Work line: one line, inside the 44px of the former counter row; marks and concern add nothing.
      await expect(async () => {
        expect(await height('order-card-progress-11')).toBeLessThanOrEqual(44)
        expect(await height('order-card-progress-12')).toBeLessThanOrEqual(44)
        expect(await height('workshop-order-card-11')).toBe(await height('workshop-order-card-12'))
        expect(await height('workshop-order-card-13')).toBe(await height('workshop-order-card-14'))
        expect(await height('workshop-order-card-15')).toBe(await height('workshop-order-card-13'))
        expect(Math.round((await box('order-card-concern-13')).width)).toBeGreaterThanOrEqual(120)
      }).toPass()

      await marked.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-3741-card-work-line-de-${width}`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      })
    }
    expect(errors).toEqual([])
  })
})
