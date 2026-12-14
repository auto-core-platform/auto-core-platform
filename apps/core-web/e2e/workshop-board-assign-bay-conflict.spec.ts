import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP, workshopOrderAssignAria } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-2511: a bay assignment the server rejects as a conflict names the reason and the card stays where it was. */
test.describe('AUT-2511: Workshop board bay conflict', () => {
  const order = {
    id: 'o1',
    orderNumber: 'WO-2026-0073',
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    mechanicId: null,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: '2026-12-01T05:00:00.000Z',
    updatedAt: '2026-12-01T05:00:00.000Z',
  }
  const conflicts = {
    WORKSHOP_BAY_OCCUPIED: {
      body: { orderNumber: 'WO-2026-0074', startAt: '2026-12-18T08:00:00.000Z', endAt: '2026-12-18T10:00:00.000Z' },
      toast: 'Dieser Arbeitsplatz ist durch WO-2026-0074 belegt.',
    },
    WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST: {
      body: {
        bookingRequestId: 'req-1',
        customerName: 'Klaus Kombi',
        startAt: '2026-12-16T07:00:00.000Z',
        endAt: '2026-12-16T08:00:00.000Z',
      },
      toast: 'Dieser Arbeitsplatz ist durch eine Online-Anfrage von Klaus Kombi reserviert.',
    },
  } as const

  async function setup(page: Page, code: keyof typeof conflicts) {
    await page.addInitScript(() => window.localStorage.setItem('workshop-board-view-mode', 'bay'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({
        json: {
          mechanics: [],
          bays: [createMockBay({ id: 'b2', name: 'Bühne 2', isActive: true, sortOrder: 2 })],
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({ json: { data: [order] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 409, code, message: 'conflict', ...conflicts[code].body }),
      }),
    )
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
  }

  /** The toast slides in and fades in: the screenshot needs its resting position and full opacity. */
  async function settledToast(page: Page, text: string) {
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(toast).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  }

  for (const width of [1280, 375]) {
    for (const code of Object.keys(conflicts) as Array<keyof typeof conflicts>) {
      test(`WHEN the bay is taken (${code}) THEN the toast names the reason and the order stays unassigned (${width}px)`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await page.setViewportSize({ width, height: 812 })
        await setup(page, code)

        await page.getByTestId('workshop-order-card-o1').getByRole('button', { name: workshopOrderAssignAria(order.orderNumber) }).click()
        await page.getByTestId('assign-bay-b2').click()

        await settledToast(page, conflicts[code].toast)
        await expect(page.getByTestId('board-column-unassigned').getByTestId('workshop-order-card-o1')).toBeVisible()
        await expect(page.getByTestId('board-column-b2').getByTestId('workshop-order-card-o1')).toHaveCount(0)
        expect(errors.filter((e) => !e.includes('/board/assign') && !e.startsWith('console: Failed to load resource'))).toEqual([])
        await testInfo.attach(`aut-2511-${code.toLowerCase()}-toast-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  }
})
