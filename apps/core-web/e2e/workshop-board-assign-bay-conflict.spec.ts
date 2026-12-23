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
      toast: 'von 09:00–11:00 durch WO-2026-0074 belegt',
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

  type AssignAnswer = { status: number; json: Record<string, unknown> }
  const conflictAnswer = (code: keyof typeof conflicts): AssignAnswer => ({
    status: 409,
    json: { statusCode: 409, code, message: 'conflict', ...conflicts[code].body },
  })

  async function setup(page: Page, answer: AssignAnswer) {
    let assigned = false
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
      route.fulfill({ json: { data: [assigned ? { ...order, bayId: 'b2' } : order] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
      assigned = answer.status === 200
      return route.fulfill(answer)
    })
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
        await setup(page, conflictAnswer(code))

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

  async function assignToBay(page: Page) {
    await page.getByTestId('workshop-order-card-o1').getByRole('button', { name: workshopOrderAssignAria(order.orderNumber) }).click()
    await page.getByTestId('assign-bay-b2').click()
  }

  for (const width of [1280, 375]) {
    test(`AUT-3749: WHEN the bay is booked later today THEN the order is assigned with a hint (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height: 812 })
      await setup(page, { status: 200, json: { id: 'o1', bayId: 'b2', bayNextBookedAt: '2026-12-18T13:00:00.000Z' } })

      await assignToBay(page)

      await settledToast(page, 'Bühne 2 ist ab 14:00 vergeben')
      await expect(page.getByTestId('board-column-b2').getByTestId('workshop-order-card-o1')).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach(`aut-3749-booked-later-hint-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`AUT-3749: WHEN the planned time overlaps an appointment THEN the toast names its time (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      await setup(page, {
        status: 409,
        json: {
          statusCode: 409,
          code: 'WORKSHOP_BAY_OCCUPIED',
          message: 'conflict',
          orderNumber: 'WO-2026-0062',
          startAt: '2026-12-18T13:00:00.000Z',
          endAt: '2026-12-18T15:00:00.000Z',
        },
      })

      await assignToBay(page)

      await settledToast(page, 'von 14:00–16:00 durch WO-2026-0062 belegt')
      await expect(page.getByTestId('board-column-unassigned').getByTestId('workshop-order-card-o1')).toBeVisible()
      await testInfo.attach(`aut-3749-overlap-time-toast-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
