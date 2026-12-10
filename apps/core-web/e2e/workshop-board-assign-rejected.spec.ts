import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP, workshopOrderAssignAria } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-1871: a rejected assignment names the order and the reason, and the board reloads. */
test.describe('AUT-1871: Workshop board rejected assignment', () => {
  const MECHANIC_ID = 'emp-active'
  const baseOrder = {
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
  const orders = [
    { ...baseOrder, id: 'o1', orderNumber: 'WO-2026-0004' },
    { ...baseOrder, id: 'o2', orderNumber: 'WO-2026-0005' },
  ]

  async function setup(page: Page, reject: { status: number; code: string }) {
    let board = structuredClone(orders)
    let boardLoads = 0
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({
        json: {
          mechanics: [createMockEmployee({ id: MECHANIC_ID, name: 'Alex Novak', role: 'MECHANIC', isActive: true, sortOrder: 1 })],
          bays: [],
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) => {
      boardLoads += 1
      return route.fulfill({ json: { data: board } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), async (route) => {
      // The order was closed meanwhile: the next board load no longer lists it.
      if (reject.code === 'WORKSHOP_BOARD_ORDER_NOT_ACTIVE') board = board.filter((order) => order.id !== 'o1')
      await route.fulfill({
        status: reject.status,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: reject.status, code: reject.code, message: 'rejected' }),
      })
    })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
    return { loads: () => boardLoads }
  }

  /** The toast slides in and fades in: the screenshot needs its resting position and full opacity. */
  async function settledToast(page: Page, text: string) {
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(toast).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
    return toast
  }

  async function assignFirstOrder(page: Page) {
    await page.getByTestId('workshop-order-card-o1').getByRole('button', { name: workshopOrderAssignAria('WO-2026-0004') }).click()
    await page.getByTestId(`assign-mechanic-${MECHANIC_ID}`).click()
  }

  test('WHEN the order was closed meanwhile THEN a toast names order and reason and the card disappears', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { loads } = await setup(page, { status: 422, code: 'WORKSHOP_BOARD_ORDER_NOT_ACTIVE' })
    const before = loads()
    await assignFirstOrder(page)
    await settledToast(page, 'Auftrag WO-2026-0004 ist bereits abgeschlossen. Board aktualisiert.')
    await expect(page.getByTestId('workshop-order-card-o1')).toHaveCount(0)
    expect(loads()).toBeGreaterThan(before)
    expect(errors.filter((e) => !e.includes('/board/assign') && !e.startsWith('console: Failed to load resource'))).toEqual([])
    await testInfo.attach('aut-1871-order-closed-toast-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the mechanic is inactive THEN the toast names the reason and the board reloads', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { loads } = await setup(page, { status: 404, code: 'WORKSHOP_BOARD_MECHANIC_INACTIVE' })
    const before = loads()
    await assignFirstOrder(page)
    await settledToast(page, 'Auftrag WO-2026-0004: Mechaniker ist inaktiv. Board aktualisiert.')
    expect(loads()).toBeGreaterThan(before)
    expect(errors.filter((e) => !e.includes('/board/assign') && !e.startsWith('console: Failed to load resource'))).toEqual([])
    await testInfo.attach('aut-1871-mechanic-inactive-toast-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the order was closed at 375px THEN the toast is readable', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setup(page, { status: 422, code: 'WORKSHOP_BOARD_ORDER_NOT_ACTIVE' })
    await assignFirstOrder(page)
    await settledToast(page, 'Auftrag WO-2026-0004 ist bereits abgeschlossen. Board aktualisiert.')
    await testInfo.attach('aut-1871-order-closed-toast-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
