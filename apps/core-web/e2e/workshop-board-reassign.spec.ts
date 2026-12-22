import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP, workshopOrderAssignAria } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockEmployee } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/** AUT-1852: orders on an inactive/unknown resource must stay visible and reassignable. */
test.describe('AUT-1852: Workshop board reassign column', () => {
  const ACTIVE_ID = 'emp-active'
  const INACTIVE_ID = 'emp-inactive'
  const BAY_ID = 'bay-active'
  const BAY_2_ID = 'bay-second'

  const baseOrder = {
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  const orders = [
    { ...baseOrder, id: 'o1', orderNumber: 'WO-1', mechanicId: ACTIVE_ID, bayId: null },
    { ...baseOrder, id: 'o2', orderNumber: 'WO-2', mechanicId: INACTIVE_ID, bayId: 'bay-gone' },
    { ...baseOrder, id: 'o3', orderNumber: 'WO-3', mechanicId: INACTIVE_ID, bayId: null },
    { ...baseOrder, id: 'o4', orderNumber: 'WO-4', mechanicId: null, bayId: null },
    { ...baseOrder, id: 'o5', orderNumber: 'WO-5', mechanicId: null, bayId: BAY_ID },
  ]
  const resources = {
    mechanics: [createMockEmployee({ id: ACTIVE_ID, name: 'Alex Novak', role: 'MECHANIC', isActive: true, sortOrder: 1 })],
    bays: [createMockBay({ id: BAY_ID, name: 'Bay 01', isActive: true, sortOrder: 1 }), createMockBay({ id: BAY_2_ID, name: 'Bay 02', isActive: true, sortOrder: 2 })],
  }

  async function setup(page: Page, opts: { resourcesStatus?: number; viewMode?: 'mechanic' | 'bay'; extraOrders?: Record<string, unknown>[] } = {}) {
    const board = structuredClone([...orders, ...(opts.extraOrders ?? [])])
    await page.addInitScript((mode) => {
      window.localStorage.setItem('workshop-board-view-mode', mode)
    }, opts.viewMode ?? 'mechanic')
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      opts.resourcesStatus && opts.resourcesStatus !== 200
        ? route.fulfill({ status: opts.resourcesStatus, contentType: 'application/json', body: '{}' })
        : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(resources) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: board }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), async (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, string>
      const order = board.find((o) => o.id === body['orderId'])
      if (order) {
        if ('mechanicId' in body) order.mechanicId = (body['mechanicId'] ?? null) as string | null
        if ('bayId' in body) order.bayId = (body['bayId'] ?? null) as string | null
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: body['orderId'], mechanicId: order?.mechanicId ?? null, bayId: order?.bayId ?? null, updatedAt: new Date().toISOString() }),
      })
    })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
  }

  test('WHEN the bay view is open THEN orders on an unknown bay show in Neu zuweisen and all cards are visible', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, { viewMode: 'bay' })
    await expect(page.getByTestId('board-column-reassign')).toContainText('WO-2')
    await expect(page.locator('[data-testid^="workshop-order-card-"]')).toHaveCount(orders.length)
    expect(errors).toEqual([])
    await testInfo.attach('aut-1852-reassign-bay-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a card in Neu zuweisen is quick-assigned THEN it moves to the chosen mechanic', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page)

    await test.step("inactive mechanic's orders show in Neu zuweisen and the card count equals board/active", async () => {
      const reassign = page.getByTestId('board-column-reassign')
      await expect(reassign).toContainText(DE_WORKSHOP.board.reassign.title)
      await expect(reassign).toContainText('WO-2')
      await expect(reassign).toContainText('WO-3')
      await expect(page.getByTestId('board-column-unassigned')).toContainText('WO-4')
      await expect(page.locator('[data-testid^="workshop-order-card-"]')).toHaveCount(orders.length)
      expect(errors).toEqual([])
      await testInfo.attach('aut-1852-reassign-mechanic-de', { body: await page.screenshot(), contentType: 'image/png' })
    })

    await test.step('quick assign moves the Neu zuweisen card to the chosen mechanic', async () => {
      const card = page.getByTestId('workshop-order-card-o3')
      await card.getByRole('button', { name: workshopOrderAssignAria('WO-3') }).click()
      await page.getByTestId(`assign-mechanic-${ACTIVE_ID}`).click()
      await expect(page.getByTestId(`board-column-${ACTIVE_ID}`)).toContainText('WO-3')
      await expect(page.getByTestId('board-column-reassign')).not.toContainText('WO-3')
      expect(errors).toEqual([])
      await testInfo.attach('aut-1852-reassign-done-de', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test('WHEN a card is moved THEN the toast names order and target and Rückgängig puts it back (AUT-1875)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page)

    const card = page.getByTestId('workshop-order-card-o4')
    await expect(page.getByTestId('board-column-unassigned')).toContainText('WO-4')
    await card.getByRole('button', { name: workshopOrderAssignAria('WO-4') }).click()
    await page.getByTestId(`assign-mechanic-${ACTIVE_ID}`).click()

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'WO-4 → Alex Novak' })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(page.getByTestId(`board-column-${ACTIVE_ID}`)).toContainText('WO-4')
    await testInfo.attach('aut-1875-move-toast-undo-de', { body: await page.screenshot(), contentType: 'image/png' })

    await toast.getByRole('button', { name: 'Rückgängig' }).click()
    await expect(page.getByTestId('board-column-unassigned')).toContainText('WO-4')
    await expect(page.getByTestId(`board-column-${ACTIVE_ID}`)).not.toContainText('WO-4')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1875-move-undone-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a card is moved to another bay THEN Rückgängig puts it back on the previous bay (AUT-1875)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, { viewMode: 'bay' })
    await expect(page.getByTestId(`board-column-${BAY_ID}`)).toContainText('WO-5')

    await page.getByTestId('workshop-order-card-o5').getByRole('button', { name: workshopOrderAssignAria('WO-5') }).click()
    await page.getByTestId(`assign-bay-${BAY_2_ID}`).click()
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'WO-5 → Bay 02' })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(page.getByTestId(`board-column-${BAY_2_ID}`)).toContainText('WO-5')

    await toast.getByRole('button', { name: 'Rückgängig' }).click()
    await expect(page.getByTestId(`board-column-${BAY_ID}`)).toContainText('WO-5')
    await expect(page.getByTestId(`board-column-${BAY_2_ID}`)).not.toContainText('WO-5')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1875-bay-undone-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the resources request fails THEN the load error is shown instead of the Neu zuweisen column (AUT-1853)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, { resourcesStatus: 500 })
    await expect(page.getByText(DE_WORKSHOP.board.loadError.title)).toBeVisible()
    await expect(page.getByTestId('board-column-reassign')).toHaveCount(0)
    await expect(page.locator('[data-testid^="workshop-order-card-"]')).toHaveCount(0)
    // Only the deliberate 500 on the resources request (and the browser's console echo of it) is expected.
    expect(errors.filter((e) => !e.includes('/api/workshop/resources') && !e.includes('status of 500'))).toEqual([])
    await testInfo.attach('aut-1852-reassign-resources-error-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the board is opened at 375px THEN the Neu zuweisen column fits without page scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    await setup(page)
    await expect(page.getByTestId('board-column-reassign')).toBeVisible()
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await testInfo.attach('aut-1852-reassign-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-1869: WHEN Mechaniker entfernen is chosen in the Zuweisen menu THEN the card moves to Nicht zugewiesen via PATCH null', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page)
    const card = page.getByTestId('workshop-order-card-o1')
    await card.getByRole('button', { name: workshopOrderAssignAria('WO-1') }).click()
    await expect(page.getByTestId('unassign-bay')).toHaveCount(0)
    await expect(page.getByTestId('unassign-mechanic')).toHaveText('Mechaniker entfernen')
    await testInfo.attach('aut-1869-unassign-menu-de', { body: await page.screenshot(), contentType: 'image/png' })
    const request = page.waitForRequest((r) => r.url().includes('/api/workshop/board/assign') && r.method() === 'PATCH')
    await page.getByTestId('unassign-mechanic').click()
    expect(JSON.parse((await request).postData() ?? '{}')).toEqual({ orderId: 'o1', mechanicId: null, expectedMechanicId: ACTIVE_ID })
    await expect(page.getByTestId('board-column-unassigned')).toContainText('WO-1')
    await expect(page.getByTestId(`board-column-${ACTIVE_ID}`)).not.toContainText('WO-1')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1869-unassign-done-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-1869: WHEN an order has no mechanic and no bay THEN the Zuweisen menu has no remove entries', async ({ page }, testInfo) => {
    await setup(page)
    await page.getByTestId('workshop-order-card-o4').getByRole('button', { name: workshopOrderAssignAria('WO-4') }).click()
    await expect(page.getByTestId(`assign-mechanic-${ACTIVE_ID}`)).toBeVisible()
    await expect(page.getByTestId('unassign-mechanic')).toHaveCount(0)
    await expect(page.getByTestId('unassign-bay')).toHaveCount(0)
    await testInfo.attach('aut-1869-unassign-none-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-1869: WHEN Arbeitsplatz entfernen is chosen in the Zuweisen menu THEN the card moves to Nicht zugewiesen via PATCH null (bay view)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, { viewMode: 'bay' })
    await expect(page.getByTestId(`board-column-${BAY_ID}`)).toContainText('WO-5')
    await page.getByTestId('workshop-order-card-o5').getByRole('button', { name: workshopOrderAssignAria('WO-5') }).click()
    await expect(page.getByTestId('unassign-mechanic')).toHaveCount(0)
    await expect(page.getByTestId('unassign-bay')).toHaveText('Arbeitsplatz entfernen')
    await testInfo.attach('aut-1869-unassign-bay-menu-de', { body: await page.screenshot(), contentType: 'image/png' })
    const request = page.waitForRequest((r) => r.url().includes('/api/workshop/board/assign') && r.method() === 'PATCH')
    await page.getByTestId('unassign-bay').click()
    expect(JSON.parse((await request).postData() ?? '{}')).toEqual({ orderId: 'o5', bayId: null, expectedBayId: BAY_ID })
    const movedToast = page.locator('[data-sonner-toast]').filter({ hasText: 'WO-5 → Nicht zugewiesen' })
    await expect(movedToast).toBeVisible()
    await expect(page.getByTestId('board-column-unassigned')).toContainText('WO-5')
    await expect(page.getByTestId(`board-column-${BAY_ID}`)).not.toContainText('WO-5')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1869-unassign-bay-done-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-1874: WHEN a bay assignment is undone THEN the toast says Arbeitsplatz zugewiesen', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, { viewMode: 'bay' })
    await page.getByTestId('workshop-order-card-o5').getByRole('button', { name: workshopOrderAssignAria('WO-5') }).click()
    await page.getByTestId('unassign-bay').click()
    const movedToast = page.locator('[data-sonner-toast]').filter({ hasText: 'WO-5 → Nicht zugewiesen' })
    await expect(movedToast).toBeVisible()
    await movedToast.getByRole('button', { name: 'Rückgängig' }).click()
    const assignedToast = page.locator('[data-sonner-toast]').filter({ hasText: 'Arbeitsplatz zugewiesen' })
    await expect(assignedToast).toBeVisible()
    await expect(page.getByTestId(`board-column-${BAY_ID}`)).toContainText('WO-5')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1874-toast-bay-assigned-de', { body: await assignedToast.screenshot(), contentType: 'image/png' })
  })

  test('AUT-1874: WHEN a bay assignment is quick-assigned and undone THEN the toast says Arbeitsplatzzuweisung entfernt', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, { viewMode: 'bay' })
    await page.getByTestId('workshop-order-card-o4').getByRole('button', { name: workshopOrderAssignAria('WO-4') }).click()
    await page.getByTestId(`assign-bay-${BAY_ID}`).click()
    const movedToast = page.locator('[data-sonner-toast]').filter({ hasText: 'WO-4 → Bay 01' })
    await expect(movedToast).toBeVisible()
    await expect(page.getByTestId(`board-column-${BAY_ID}`)).toContainText('WO-4')
    await movedToast.getByRole('button', { name: 'Rückgängig' }).click()
    const unassignedToast = page.locator('[data-sonner-toast]').filter({ hasText: 'Arbeitsplatzzuweisung entfernt' })
    await expect(unassignedToast).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('aut-1874-toast-bay-unassigned-de', { body: await unassignedToast.screenshot(), contentType: 'image/png' })
  })

  const scheduledOrder = {
    ...baseOrder,
    id: 'o6',
    orderNumber: 'WO-6',
    status: 'SCHEDULED',
    mechanicId: null,
    bayId: BAY_ID,
    scheduledStartAt: '2026-12-16T09:00:00.000Z',
    scheduledEndAt: '2026-12-16T11:00:00.000Z',
  }

  for (const viewport of [{ name: 'desktop', width: 1280, height: 800 }, { name: '375', width: 375, height: 800 }]) {
    test(`AUT-2512: WHEN the bay of a scheduled order is removed THEN a dialog asks first and the order lands in Nicht zugewiesen (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await setup(page, { viewMode: 'bay', extraOrders: [scheduledOrder] })
      await page.getByTestId('workshop-order-card-o6').getByRole('button', { name: workshopOrderAssignAria('WO-6') }).click()
      await page.getByTestId('unassign-bay').click()

      const dialog = page.getByTestId('board-bay-removal-dialog')
      await expect(dialog).toContainText('Arbeitsplatz entfernen?')
      await expect(dialog).toContainText('WO-6 bleibt terminiert, aber ohne Arbeitsplatz.')
      await testInfo.attach(`aut-2512-bay-removal-dialog-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByTestId('board-bay-removal-cancel').click()
      await expect(dialog).toBeHidden()
      await expect(page.getByTestId(`board-column-${BAY_ID}`)).toContainText('WO-6')

      await page.getByTestId('workshop-order-card-o6').getByRole('button', { name: workshopOrderAssignAria('WO-6') }).click()
      await page.getByTestId('unassign-bay').click()
      const request = page.waitForRequest((r) => r.url().includes('/api/workshop/board/assign') && r.method() === 'PATCH')
      await page.getByTestId('board-bay-removal-confirm').click()
      expect(JSON.parse((await request).postData() ?? '{}')).toEqual({ orderId: 'o6', bayId: null, expectedBayId: BAY_ID })
      await expect(page.getByTestId('board-column-unassigned')).toContainText('WO-6')
      expect(errors).toEqual([])
      await testInfo.attach(`aut-2512-bay-removal-done-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
