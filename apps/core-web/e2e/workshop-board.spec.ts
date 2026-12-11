import { test, expect, type Locator } from '@playwright/test'
import { DE_STATUS } from './helpers/de-enums'
import {
  DE_WORKSHOP,
  workshopBoardA11yDroppedOn,
  workshopEmptyMechanicsTitle,
  workshopOrderAssignAria,
  workshopOrderMoveAria,
} from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoAxeViolationsForRules } from './utils/a11y'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import {
  createMockEmployee,
  createMockBay,
  createMockWorkshopOrder,
} from './utils/mock-factories'
import { TouchGestureClient } from './utils/touch-gestures'

/** Waits until the element's horizontal scroll position no longer changes between two samples. */
async function expectScrollSettled(scroller: Locator) {
  let previous = Number.NaN
  await expect
    .poll(
      async () => {
        const current = await scroller.evaluate((element) => element.scrollLeft)
        const settled = current === previous
        previous = current
        return settled
      },
      { intervals: [150] },
    )
    .toBe(true)
}

/**
 * Blueprint: Workshop Board
 *
 * E2E tests for the Workshop Kanban Board page (/workshop/board).
 * Covers:
 * - Page rendering with correct header structure and view toggle.
 * - Dynamic swimlane columns built from /api/workshop/resources.
 * - Board cards rendered from /api/workshop/board/active with parts status.
 * - View mode toggle (mechanic ↔ bay) and localStorage persistence.
 * - Empty-state rendering when no resources are configured.
 * - Board assignment via PATCH /api/workshop/board/assign.
 * - Unassigned column is always visible regardless of view mode.
 */
test.describe('Blueprint: Workshop Board', () => {
  const MECHANIC_ID = 'emp-mech-001'
  const BAY_ID = 'bay-001'
  const ORDER_ID = 'ws-board-001'
  const ORDER_ID_2 = 'ws-board-002'

  const mockMechanic = createMockEmployee({
    id: MECHANIC_ID,
    name: 'Alex Novak',
    role: 'MECHANIC',
    isActive: true,
    sortOrder: 1,
  })

  const mockBay = createMockBay({
    id: BAY_ID,
    name: 'Bay 01',
    isActive: true,
    sortOrder: 1,
  })

  const mockResources = {
    mechanics: [mockMechanic],
    bays: [mockBay],
  }

  const mockOrder = {
    id: ORDER_ID,
    orderNumber: 'WO-2026-0001',
    status: 'INTAKE',
    customer: {
      id: 'cust-1',
      type: 'PRIVATE',
      firstName: 'John',
      lastName: 'Doe',
      companyName: null,
    },
    vehicle: {
      id: 'veh-1',
      make: 'Skoda',
      model: 'Octavia',
      year: 2020,
      plate: 'SK-2020-OCT',
    },
    mechanicId: MECHANIC_ID,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'READY',
    tasks: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }

  const mockUnassignedOrder = {
    id: ORDER_ID_2,
    orderNumber: 'WO-2026-0002',
    status: 'SCHEDULED',
    customer: {
      id: 'cust-2',
      type: 'PRIVATE',
      firstName: 'Maria',
      lastName: 'Müller',
      companyName: null,
    },
    vehicle: {
      id: 'veh-2',
      make: 'VW',
      model: 'Golf',
      year: 2022,
      plate: 'VW-2022-GLF',
    },
    mechanicId: null,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }

  const mockBoardActiveResponse = {
    data: [mockOrder, mockUnassignedOrder],
  }

  async function setupBoardRoutes(page: import('@playwright/test').Page) {
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/resources'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockResources),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/active'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockBoardActiveResponse),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'),
      async (route) => {
        const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: body['orderId'],
            mechanicId: body['mechanicId'] ?? null,
            bayId: body['bayId'] ?? null,
            updatedAt: new Date().toISOString(),
          }),
        })
      },
    )
  }

  test('Board renders with page header and view toggle', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    await setupBoardRoutes(page)
    await corePage.navigate('/workshop/board')

    // Header title (top-left)
    await expect(page.getByRole('heading', { name: DE_WORKSHOP.board.title, exact: true })).toBeVisible()

    // View toggle top-right
    await expect(page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byMechanic })).toBeVisible()
    await expect(page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byBay })).toBeVisible()
  })

  test('Board renders mechanic swimlane columns with order cards', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    await setupBoardRoutes(page)

    // Clear any persisted view mode so we always start on mechanic view
    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    // Mechanic column "Alex Novak" should appear
    await expect(page.getByTestId('board-column-emp-mech-001')).toBeVisible()

    // Unassigned column is always present
    await expect(page.getByTestId('board-column-unassigned')).toBeVisible()

    // Assigned order card under mechanic
    await expect(page.getByText('WO-2026-0001')).toBeVisible()
    await expect(page.getByText(/John Doe/)).toBeVisible()
    await expect(page.getByText(/Skoda Octavia/i)).toBeVisible()

    // Unassigned order card in Unassigned column
    await expect(page.getByText('WO-2026-0002')).toBeVisible()
    await expect(page.getByText(/Maria Müller/i)).toBeVisible()
  })

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 800 },
  ]) {
    test(`AUT-1861 Board shows finished uninvoiced cars in the pickup section (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
      await page.setViewportSize(viewport)
      await setupBoardRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ...mockBoardActiveResponse,
            completed: [
              {
                id: 'ws-done-005',
                orderNumber: 'WO-2026-0005',
                customer: { id: 'cust-5', type: 'PRIVATE', firstName: 'Anna', lastName: 'Leitner', companyName: null },
                vehicle: { id: 'veh-5', make: 'Skoda', model: 'Fabia', year: 2019, plate: 'MD-818UA' },
                completedAt: new Date().toISOString(),
              },
            ],
          }),
        })
      })
      await corePage.navigate('/workshop/board')

      const section = page.getByTestId('board-column-completed')
      await section.scrollIntoViewIfNeeded()
      await expect(section.getByText(DE_WORKSHOP.board.completed.title)).toBeVisible()
      await expect(section.getByText('MD-818UA')).toBeVisible()
      await expect(section.getByText(/fertig seit \d{2}:\d{2}/)).toBeVisible()
      await expect(section.getByRole('link', { name: /WO-2026-0005/ })).toHaveAttribute('href', '/workshop/orders/ws-done-005')
      await expect(page.getByTestId('board-column-unassigned')).not.toContainText('WO-2026-0005')

      await testInfo.attach(`board-completed-section-de-${viewport.width}`, {
        body: await section.screenshot(),
        contentType: 'image/png',
      })
      expect(errors, 'no console or network errors').toEqual([])
    })
  }

  test('AUT-1861 Board shows the empty pickup section when no finished cars exist', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
    await setupBoardRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await corePage.navigate('/workshop/board')

    const section = page.getByTestId('board-column-completed')
    await section.scrollIntoViewIfNeeded()
    await expect(section.getByText(DE_WORKSHOP.board.completed.emptyTitle)).toBeVisible()
    await testInfo.attach('board-completed-section-empty-de-1280', {
      body: await section.screenshot(),
      contentType: 'image/png',
    })
    expect(errors, 'no console or network errors').toEqual([])
  })

  test('Board renders bay swimlane columns when switching to Bay view', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    await setupBoardRoutes(page)

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    // Switch to bay view
    await page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byBay }).click()

    // Bay column "Bay 01" should appear
    await expect(page.getByTestId('board-column-bay-001')).toBeVisible()

    // Unassigned column is still visible
    await expect(page.getByTestId('board-column-unassigned')).toBeVisible()
  })

  test.describe('Status view (AUT-1863)', () => {
    // All five lanes fit side by side, so each screenshot shows every lane header, count and card.
    test.use({ viewport: { width: 1920, height: 1080 } })

    const statusOrder = (id: string, orderNumber: string, patch: Record<string, unknown>) => ({
      ...mockUnassignedOrder,
      id,
      orderNumber,
      ...patch,
    })
    const statusOrders = [
      statusOrder('st-1', 'WO-2026-0001', { status: 'SCHEDULED' }),
      statusOrder('st-2', 'WO-2026-0002', { status: 'INTAKE' }),
      statusOrder('st-3', 'WO-2026-0003', { status: 'IN_PROGRESS', partsStatus: 'WAITING' }),
      statusOrder('st-4', 'WO-2026-0004', { status: 'INTAKE', partsStatus: 'SHORTAGE' }),
      statusOrder('st-5', 'WO-2026-0005', {
        status: 'IN_PROGRESS',
        tasks: [{ id: 't-1', title: 'Service', status: 'IN_PROGRESS', mechanicId: null, lineItems: [] }],
      }),
      statusOrder('st-9', 'WO-2026-0009', {
        status: 'IN_PROGRESS',
        tasks: [{ id: 't-9', title: 'Bremsen', status: 'WAITING_CUSTOMER', mechanicId: null, lineItems: [] }],
      }),
      statusOrder('st-6', 'WO-2026-0006', { status: 'COMPLETED' }),
      statusOrder('st-7', 'WO-2026-0007', { status: 'INVOICED', partsStatus: 'WAITING' }),
    ]

    /** Like the real API: finished orders only come back when `includeDone=true` is asked for (status view). */
    async function setup(page: import('@playwright/test').Page, failBoard = false, empty = false) {
      const boardUrls: string[] = []
      await setupBoardRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), async (route) => {
        boardUrls.push(route.request().url())
        if (failBoard) {
          await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
          return
        }
        const includeDone = route.request().url().includes('includeDone=true')
        const data = empty
          ? []
          : statusOrders.filter((order) => includeDone || !['COMPLETED', 'INVOICED'].includes(order.status as string))
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
      })
      return boardUrls
    }

    test('WHEN "Nach Status" is chosen THEN the URL carries view=status and Wartet lists parts and approval waits', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.addInitScript(() => window.localStorage.removeItem('workshop-board-view-mode'))
      const boardUrls = await setup(page)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
      expect(boardUrls.every((url) => !url.includes('includeDone'))).toBe(true)

      await page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byStatus }).click()
      await expect(page).toHaveURL(/[?&]view=status/)

      const waiting = page.getByTestId('board-column-waiting')
      await expect(waiting.getByText('WO-2026-0003')).toBeVisible()
      await expect(waiting.getByText('WO-2026-0004')).toBeVisible()
      await expect(waiting.getByText('WO-2026-0009')).toBeVisible()
      await expect(waiting.getByText('WO-2026-0005')).toHaveCount(0)
      await expect(page.getByTestId('board-column-inProgress').getByText('WO-2026-0005')).toBeVisible()
      // Finished orders come from includeDone=true; the other views never ask for them.
      await expect(page.getByTestId('board-column-done').getByText('WO-2026-0006')).toBeVisible()
      await expect(page.getByTestId('board-column-done').getByText('WO-2026-0007')).toBeVisible()
      await expect(waiting.getByText('WO-2026-0007')).toHaveCount(0)
      expect(boardUrls.some((url) => url.includes('includeDone=true'))).toBe(true)
      await expect(page.getByTestId('board-column-unassigned')).toHaveCount(0)
      await waiting.scrollIntoViewIfNeeded()
      expect(errors).toEqual([])
      await testInfo.attach('status-view-waiting-de-1920', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN /workshop/board?view=status is opened THEN the status view is selected', async ({ page }, testInfo) => {
      await setup(page)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board?view=status')
      await expect(page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byStatus })).toBeChecked()
      await expect(page.getByTestId('board-column-scheduled')).toBeVisible()
      await testInfo.attach('status-view-url-de-1920', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a card is in the status view THEN it offers no assign menu and no move handle (display only)', async ({ page }, testInfo) => {
      await setup(page)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board?view=status')
      const card = page.getByTestId('workshop-order-card-st-3')
      await expect(card).toBeVisible()
      await expect(card.getByRole('button')).toHaveCount(0)
      await testInfo.attach('status-view-readonly-de-1920', {
        body: await page.getByTestId('board-column-waiting').screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the board has no orders THEN all five lanes show the empty text', async ({ page }, testInfo) => {
      await setup(page, false, true)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board?view=status')
      for (const lane of ['scheduled', 'intake', 'inProgress', 'waiting', 'done']) {
        await expect(page.getByTestId(`board-column-${lane}`).getByText(DE_WORKSHOP.board.emptyColumn)).toBeVisible()
      }
      await testInfo.attach('status-view-empty-de-1920', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN loading the board fails THEN the load error shows in the status view', async ({ page }, testInfo) => {
      await setup(page, true)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board?view=status')
      await expect(page.getByText(DE_WORKSHOP.board.loadError.title)).toBeVisible()
      await testInfo.attach('status-view-error-de-1920', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the status view is opened at 375px THEN the toggle fits and the page does not scroll sideways', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await setup(page)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board?view=status')
      const status = page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byStatus })
      await expect(status).toBeVisible()
      expect((await status.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
      await expectNoPageScroll(page)
      await testInfo.attach('status-view-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test('View mode persists across page refreshes via localStorage', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    await setupBoardRoutes(page)

    await page.addInitScript(() => {
      window.localStorage.setItem('workshop-board-view-mode', 'bay')
    })

    await corePage.navigate('/workshop/board')

    // Should start in bay mode — "Bay 01" column visible
    await expect(page.getByTestId('board-column-bay-001')).toBeVisible()
    // Mechanic column "Alex Novak" should NOT appear in bay mode
    await expect(page.getByTestId('board-column-emp-mech-001')).not.toBeVisible()
  })

  test('Cards show parts status badge when actionable (READY) and omit NO_PARTS', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    await setupBoardRoutes(page)

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    // First card has READY parts status
    await expect(page.getByText('WO-2026-0001')).toBeVisible()
    await expect(page.getByText(DE_STATUS.READY).first()).toBeVisible()

    // Second card has NO_PARTS (omitted per AUT-952)
    await expect(page.getByText('WO-2026-0002')).toBeVisible()
    await expect(page.getByText(DE_STATUS.NO_PARTS)).toHaveCount(0)
  })

  test('Empty state card renders when no mechanic resources exist', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    // Override resources with empty mechanics
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/resources'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ mechanics: [], bays: [mockBay] }),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/active'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [] }),
        })
      },
    )

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    // Empty state card
    await expect(page.getByText(workshopEmptyMechanicsTitle())).toBeVisible()
    await expect(page.getByRole('link', { name: new RegExp(DE_WORKSHOP.board.emptyResources.goToSettings, 'i') })).toBeVisible()

    // Unassigned column still visible alongside the empty state
    await expect(page.getByText(DE_WORKSHOP.board.unassigned)).toBeVisible()
  })

  test.describe('AUT-1860 day filter', () => {
    const TOMORROW_ORDER = {
      ...mockUnassignedOrder,
      id: 'ws-board-tomorrow',
      orderNumber: 'WO-2026-0001-LATER',
      mechanicId: MECHANIC_ID,
    }

    /** Mirrors the server: the later order only appears once the selected day reaches its appointment. */
    async function routeBoardByDate(page: import('@playwright/test').Page, requestedDates: string[]) {
      await setupBoardRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      const tomorrow = '2999-01-02'
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), async (route) => {
        const date = new URL(route.request().url()).searchParams.get('date') ?? ''
        requestedDates.push(date)
        const data = date >= tomorrow ? [mockOrder, TOMORROW_ORDER] : [mockOrder]
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
      })
    }

    for (const width of [1280, 375] as const) {
      test(`WHEN the board opens at ${width}px THEN it shows today and a later appointment is not in the column`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await page.setViewportSize({ width, height: 812 })
        const requestedDates: string[] = []
        await routeBoardByDate(page, requestedDates)
        await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

        await expect(page.getByText('WO-2026-0001', { exact: true })).toBeVisible()
        await expect(page.getByText('WO-2026-0001-LATER')).toHaveCount(0)
        await expect(page.getByRole('button', { name: DE_WORKSHOP.board.day.today })).toBeDisabled()
        expect(requestedDates[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        if (width === 375) {
          await expectNoPageScroll(page)
          const next = await page.getByRole('link', { name: DE_WORKSHOP.board.day.next }).boundingBox()
          expect(next?.width ?? 0).toBeGreaterThanOrEqual(44)
          expect(next?.height ?? 0).toBeGreaterThanOrEqual(44)
        }
        expect(errors).toEqual([])
        await testInfo.attach(`workshop-board-day-today-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }

    test('WHEN ?date= names the appointment day THEN the later order shows and a reload keeps the day', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requestedDates: string[] = []
      await routeBoardByDate(page, requestedDates)
      const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
      await corePage.navigate('/workshop/board?date=2999-01-02')

      await expect(page.getByText('WO-2026-0001-LATER')).toBeVisible()
      await page.reload()
      await expect(page.getByText('WO-2026-0001-LATER')).toBeVisible()
      expect(page.url()).toContain('date=2999-01-02')
      expect(requestedDates.at(-1)).toBe('2999-01-02')
      expect(errors).toEqual([])
      await testInfo.attach('workshop-board-day-later-date-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN next day is clicked THEN ?date= changes and the board reloads for that day', async ({ page }, testInfo) => {
      const requestedDates: string[] = []
      await routeBoardByDate(page, requestedDates)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board?date=2999-01-01')
      await expect(page.getByText('WO-2026-0001-LATER')).toHaveCount(0)

      await page.getByRole('link', { name: DE_WORKSHOP.board.day.next }).click()

      await expect(page.getByText('WO-2026-0001-LATER')).toBeVisible()
      await expect(page).toHaveURL(/date=2999-01-02/)
      await page.getByRole('link', { name: DE_WORKSHOP.board.day.today }).click()
      await expect(page).not.toHaveURL(/date=/)
      await testInfo.attach('workshop-board-day-next-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })

  for (const endpoint of ['/api/workshop/board/active', '/api/workshop/resources'] as const) {
    const slug = endpoint.split('/').pop()
    test(`WHEN ${endpoint} fails THEN an error with retry replaces the empty states and retry reloads`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
      await setupBoardRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      let failing = true
      await page.route(AutoCorePage.apiRouteMatcher(endpoint), async (route) => {
        if (failing) {
          await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
          return
        }
        await route.fallback()
      })

      await corePage.navigate('/workshop/board')

      const alert = page.getByRole('alert').filter({ hasText: DE_WORKSHOP.board.loadError.title })
      await expect(alert).toBeVisible()
      await expect(page.getByText(DE_WORKSHOP.board.emptyColumn)).toHaveCount(0)
      await expect(page.getByText(workshopEmptyMechanicsTitle())).toHaveCount(0)
      await testInfo.attach(`workshop-board-load-error-${slug}-de`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      failing = false
      await alert.getByRole('button', { name: 'Erneut versuchen' }).click()
      await expect(alert).toHaveCount(0)
      await expect(page.getByText(mockMechanic.name)).toBeVisible()
      // Only the deliberate 500 on the failing endpoint (and the browser's console echo of it) is expected.
      expect(errors.filter((e) => !e.includes(endpoint) && !e.includes('status of 500'))).toEqual([])
      await testInfo.attach(`workshop-board-load-error-${slug}-retried-de`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('Empty state "Go to Settings" routes to Settings employees tab', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/resources'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ mechanics: [], bays: [] }),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/active'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [] }),
        })
      },
    )

    // Intercept settings-page API calls
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } }),
      })
    })

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    await page.getByRole('link', { name: new RegExp(DE_WORKSHOP.board.emptyResources.goToSettings, 'i') }).click()

    // Should navigate to /settings/employees
    await expect(page).toHaveURL(/\/settings\/employees/)
  })

  test('Quick assign button calls PATCH /api/workshop/board/assign and moves the card', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    let assignCalled = false
    let assignPayload: Record<string, unknown> = {}
    let boardData = structuredClone(mockBoardActiveResponse)

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/resources'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockResources),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/active'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(boardData),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'),
      async (route) => {
        assignCalled = true
        assignPayload = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        boardData = {
          ...boardData,
          data: boardData.data.map((order) =>
            order.id === ORDER_ID_2 ? { ...order, mechanicId: MECHANIC_ID, bayId: null } : order,
          ),
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: ORDER_ID_2, mechanicId: MECHANIC_ID, bayId: null, updatedAt: new Date().toISOString() }),
        })
      },
    )

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    const card = page.getByTestId('workshop-order-card-ws-board-002')
    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/api/workshop/board/assign') &&
        response.request().method() === 'PATCH',
    )

    await card.getByRole('button', { name: workshopOrderAssignAria('WO-2026-0002') }).click()
    await page.getByTestId('assign-mechanic-emp-mech-001').click()
    await responsePromise

    expect(assignCalled).toBe(true)
    expect(assignPayload.orderId).toBe(ORDER_ID_2)
    expect(assignPayload.mechanicId).toBe(MECHANIC_ID)

    await expect(page.getByTestId('board-column-emp-mech-001')).toContainText('WO-2026-0002')
    await expect(page.getByTestId('board-column-unassigned')).not.toContainText('WO-2026-0002')
  })

  test('Shows horizontal scroll cues when mechanic columns overflow', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    const manyMechanics = Array.from({ length: 8 }, (_, index) =>
      createMockEmployee({
        id: `emp-mech-${index + 1}`,
        name: index === 7 ? 'Grok Bot' : `Mechanic ${index + 1}`,
        role: 'MECHANIC',
        isActive: true,
        sortOrder: index + 1,
      }),
    )

    await page.setViewportSize({ width: 1280, height: 720 })
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/resources'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ mechanics: manyMechanics, bays: [mockBay] }),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/active'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [] }),
        })
      },
    )

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    const scrollRight = page.getByRole('button', { name: 'Nach rechts scrollen' })
    await expect(scrollRight).toBeVisible()

    await scrollRight.click()

    await expect(page.getByTestId('board-column-emp-mech-8')).toBeVisible()
    await expect(page.getByText('Grok Bot')).toBeVisible()
  })

  test('Keeps the card in its column and reports the error if the assign API call fails', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/resources'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockResources),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/active'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockBoardActiveResponse),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'),
      async (route) => {
        await route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ message: 'Order is in a terminal state' }) })
      },
    )

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    const card = page.getByTestId('workshop-order-card-ws-board-002')
    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/api/workshop/board/assign') &&
        response.request().method() === 'PATCH',
    )

    await card.getByRole('button', { name: workshopOrderAssignAria('WO-2026-0002') }).click()
    await page.getByTestId('assign-mechanic-emp-mech-001').click()
    const response = await responsePromise

    expect(response.status()).toBe(422)
    await expect(page.getByText(DE_WORKSHOP.board.assignError)).toBeVisible()
    await expect(page.getByTestId('board-column-unassigned')).toContainText('WO-2026-0002')
    await expect(page.getByTestId('board-column-emp-mech-001')).not.toContainText('WO-2026-0002')
  })

  test('Drag-and-drop assigns an unassigned card to the column under the cursor', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
    const MECHANIC_ID_2 = 'emp-mech-002'
    const mockMechanic2 = createMockEmployee({
      id: MECHANIC_ID_2,
      name: 'Grok Bot',
      role: 'MECHANIC',
      isActive: true,
      sortOrder: 2,
    })

    let assignCalled = false
    let assignPayload: Record<string, unknown> = {}
    let boardData = structuredClone(mockBoardActiveResponse)

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/resources'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ mechanics: [mockMechanic, mockMechanic2], bays: [mockBay] }),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/active'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(boardData),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'),
      async (route) => {
        assignCalled = true
        assignPayload = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        boardData = {
          ...boardData,
          data: boardData.data.map((order) =>
            order.id === ORDER_ID_2 ? { ...order, mechanicId: MECHANIC_ID_2, bayId: null } : order,
          ),
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: ORDER_ID_2,
            mechanicId: MECHANIC_ID_2,
            bayId: null,
            updatedAt: new Date().toISOString(),
          }),
        })
      },
    )

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    const card = page.getByTestId('workshop-order-card-ws-board-002')
    const targetColumn = page.getByTestId(`board-column-${MECHANIC_ID_2}`)
    const cardBox = await card.boundingBox()
    const columnBox = await targetColumn.boundingBox()

    if (!cardBox || !columnBox) {
      throw new Error('Expected card and target column to be visible for drag-and-drop')
    }

    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/api/workshop/board/assign') &&
        response.request().method() === 'PATCH',
    )

    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(columnBox.x + columnBox.width / 2, columnBox.y + 80, { steps: 12 })
    await page.mouse.up()
    await responsePromise

    expect(assignCalled).toBe(true)
    expect(assignPayload.orderId).toBe(ORDER_ID_2)
    expect(assignPayload.mechanicId).toBe(MECHANIC_ID_2)

    await expect(targetColumn).toContainText('WO-2026-0002')
    await expect(targetColumn.getByTestId('workshop-order-card-ws-board-002')).toBeVisible()
    await expect(page.getByTestId('board-column-unassigned')).not.toContainText('WO-2026-0002')
    await testInfo.attach('aut-1035-board-mouse-drag', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test.describe('AUT-1864: order number links to the order', () => {
    let errors: string[] = []

    test.beforeEach(async ({ page }) => {
      errors = trackErrors(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      await setupBoardRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0001' })),
        }),
      )
      await page.addInitScript(() => {
        window.localStorage.removeItem('workshop-board-view-mode')
      })
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
    })

    test('WHEN Tab reaches the order number THEN it is a link to the order and Enter opens it', async ({ page }, testInfo) => {
      const link = page.getByRole('link', { name: 'WO-2026-0001' })
      await expect(link).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}`)
      for (let i = 0; i < 100 && !(await link.evaluate((el) => el === document.activeElement)); i += 1) {
        await page.keyboard.press('Tab')
      }
      await expect(link).toBeFocused()
      await testInfo.attach('aut-1864-order-link-focused-de', { body: await page.screenshot(), contentType: 'image/png' })
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
      await page.waitForLoadState('networkidle')
      expect(errors).toEqual([])
    })

    test('WHEN ctrl+click on the order number THEN a new tab opens and the board stays', async ({ page, context }, testInfo) => {
      const link = page.getByRole('link', { name: 'WO-2026-0001' })
      const popup = context.waitForEvent('page')
      await link.click({ modifiers: ['ControlOrMeta'] })
      const newTab = await popup
      expect(newTab.url()).toContain(`/workshop/orders/${ORDER_ID}`)
      await expect(page).toHaveURL(/\/workshop\/board/)
      expect(errors).toEqual([])
      await testInfo.attach('aut-1864-order-link-ctrl-click-board-stays-de', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a card is dragged from the order number THEN the link is not followed and the card moves', async ({ page }, testInfo) => {
      let boardData = structuredClone(mockBoardActiveResponse)
      let assignPayload: Record<string, unknown> = {}
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(boardData) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
        assignPayload = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        boardData = {
          data: boardData.data.map((o) => (o.id === ORDER_ID_2 ? { ...o, mechanicId: MECHANIC_ID, bayId: null } : o)),
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: ORDER_ID_2, mechanicId: MECHANIC_ID, bayId: null, updatedAt: new Date().toISOString() }),
        })
      })
      await page.reload()
      const link = page.getByRole('link', { name: 'WO-2026-0002' })
      const linkBox = await link.boundingBox()
      const targetColumn = page.getByTestId(`board-column-${MECHANIC_ID}`)
      const targetBox = await targetColumn.boundingBox()
      if (!linkBox || !targetBox) throw new Error('Expected link and target column')
      const assigned = page.waitForResponse(
        (r) => r.url().includes('/api/workshop/board/assign') && r.request().method() === 'PATCH',
      )
      await page.mouse.move(linkBox.x + 4, linkBox.y + linkBox.height / 2)
      await page.mouse.down()
      await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + 80, { steps: 12 })
      await page.mouse.up()
      await assigned
      expect(assignPayload['orderId']).toBe(ORDER_ID_2)
      expect(assignPayload['mechanicId']).toBe(MECHANIC_ID)
      await expect(targetColumn.getByTestId(`workshop-order-card-${ORDER_ID_2}`)).toBeVisible()
      await expect(page.getByTestId('board-column-unassigned')).not.toContainText('WO-2026-0002')
      await page.waitForTimeout(300)
      await expect(page).toHaveURL(/\/workshop\/board/)
      expect(errors).toEqual([])
      await testInfo.attach('aut-1864-drag-from-link-no-navigation-de', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  async function setupDragBoard(page: import('@playwright/test').Page, assignStatus: number) {
    const mechanic2 = createMockEmployee({
      id: 'emp-mech-002',
      name: 'Grok Bot',
      role: 'MECHANIC',
      isActive: true,
      sortOrder: 2,
    })
    // Alex Novak keeps WO-0001; Grok Bot is empty; WO-0002 is the only card in "Nicht zugeordnet".
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mechanics: [mockMechanic, mechanic2], bays: [mockBay] }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockBoardActiveResponse),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) =>
      route.fulfill({
        status: assignStatus,
        contentType: 'application/json',
        body: JSON.stringify(
          assignStatus === 200
            ? { id: ORDER_ID_2, mechanicId: 'emp-mech-002', bayId: null, updatedAt: new Date().toISOString() }
            : { message: 'Order is in a terminal state' },
        ),
      }),
    )
    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
  }

  async function startDraggingCard(page: import('@playwright/test').Page) {
    const cardBox = await page.getByTestId('workshop-order-card-ws-board-002').boundingBox()
    const targetBox = await page.getByTestId('board-column-emp-mech-002').boundingBox()
    if (!cardBox || !targetBox) throw new Error('Expected card and target column to be visible')
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + 80, { steps: 12 })
    return { targetBox }
  }

  test('WHEN a card is dragged out of a column THEN that column keeps its height and the empty state waits for the server; WHEN it hovers an empty column THEN a drop slot is shown', async ({ page }) => {
    await setupDragBoard(page, 200)
    const source = page.getByTestId('board-column-unassigned')
    const target = page.getByTestId('board-column-emp-mech-002')
    const heightBefore = (await source.boundingBox())?.height

    await startDraggingCard(page)

    expect((await source.boundingBox())?.height).toBe(heightBefore)
    await expect(source).not.toContainText(DE_WORKSHOP.board.emptyColumn)
    await expect(target.getByTestId('board-drop-slot')).toBeVisible()
    await expect(target).not.toContainText(DE_WORKSHOP.board.emptyColumn)

    // The move is server-confirmed (ADR-0036): the mocked board still lists the card as unassigned, so it stays.
    await page.mouse.up()
    await expect(source.getByTestId('workshop-order-card-ws-board-002')).toBeVisible()
    await expect(source).not.toContainText(DE_WORKSHOP.board.emptyColumn)
    await expect(target.getByTestId('workshop-order-card-ws-board-002')).toHaveCount(0)
  })

  test('WHEN the assign request fails after a drag THEN the card returns to the source column', async ({ page }) => {
    await setupDragBoard(page, 422)
    const source = page.getByTestId('board-column-unassigned')

    await startDraggingCard(page)
    await page.mouse.up()

    await expect(page.getByText(DE_WORKSHOP.board.assignError)).toBeVisible()
    await expect(source.getByTestId('workshop-order-card-ws-board-002')).toBeVisible()
    await expect(page.getByTestId('board-column-emp-mech-002')).not.toContainText('WO-2026-0002')
  })

  test('Assign button is a visible target of at least 24px and passes axe target-size', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)

    await setupBoardRoutes(page)

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    const assignButton = page.getByRole('button', { name: workshopOrderAssignAria('WO-2026-0002') })
    await expect(assignButton).toBeVisible()

    const box = await assignButton.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24)
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(24)

    await expectNoAxeViolationsForRules(page, ['target-size'])
  })

  test('Keyboard drag announces the order number and column, not the order id', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
    const MECHANIC_ID_2 = 'emp-mech-002'
    const mockMechanic2 = createMockEmployee({
      id: MECHANIC_ID_2,
      name: 'Grok Bot',
      role: 'MECHANIC',
      isActive: true,
      sortOrder: 2,
    })

    let assignPayload: Record<string, unknown> = {}
    let boardData = structuredClone(mockBoardActiveResponse)

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/resources'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ mechanics: [mockMechanic, mockMechanic2], bays: [mockBay] }),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/active'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(boardData),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'),
      async (route) => {
        assignPayload = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        boardData = {
          ...boardData,
          data: boardData.data.map((order) =>
            order.id === ORDER_ID_2 ? { ...order, mechanicId: MECHANIC_ID, bayId: null } : order,
          ),
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: ORDER_ID_2, mechanicId: MECHANIC_ID, bayId: null, updatedAt: new Date().toISOString() }),
        })
      },
    )

    await page.addInitScript(() => {
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    await corePage.navigate('/workshop/board')

    // Columns run Unassigned, Alex Novak, Grok Bot, so the card moves right until it is over Alex Novak.
    const handle = page
      .getByTestId('workshop-order-card-ws-board-002')
      .getByRole('button', { name: workshopOrderMoveAria('WO-2026-0002') })
    const liveRegion = page.locator('[id^="DndLiveRegion"]')
    await handle.focus()
    await page.keyboard.press('Space')
    // dnd-kit announces the pick-up and the first over-change back to back, so assert the order number only.
    await expect(liveRegion).toContainText('WO-2026-0002')

    for (let step = 0; step < 80; step += 1) {
      await page.keyboard.press('ArrowRight')
      if ((await liveRegion.textContent())?.includes('Mechaniker Alex Novak')) break
    }

    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/api/workshop/board/assign') &&
        response.request().method() === 'PATCH',
    )
    await page.keyboard.press('Space')
    await responsePromise

    await expect(liveRegion).toHaveText(
      workshopBoardA11yDroppedOn('WO-2026-0002', 'Alex Novak'),
    )
    await expect(liveRegion).not.toContainText(ORDER_ID_2)
    expect(assignPayload.orderId).toBe(ORDER_ID_2)
    expect(assignPayload.mechanicId).toBe(MECHANIC_ID)
    await expect(page.getByTestId('board-column-emp-mech-001')).toContainText('WO-2026-0002')
    await testInfo.attach('aut-1035-board-keyboard-drag', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN /workshop/board is opened at 375px THEN Mechaniker/Hebebühne controls sit on one row without overflow', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupBoardRoutes(page)
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const mechanic = page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byMechanic })
    const bay = page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byBay })
    await expect(mechanic).toBeVisible()
    const mechanicBox = (await mechanic.boundingBox())!
    const bayBox = (await bay.boundingBox())!
    expect(Math.abs(mechanicBox.y - bayBox.y), 'controls share one row').toBeLessThan(8)
    expect(bayBox.x, 'bay sits beside mechanic').toBeGreaterThanOrEqual(mechanicBox.x + mechanicBox.width - 1)
    expect(bayBox.x + bayBox.width).toBeLessThanOrEqual(375)
    expect(mechanicBox.height).toBeGreaterThanOrEqual(43.5)
    expect(bayBox.height).toBeGreaterThanOrEqual(43.5)
    await expectNoPageScroll(page)
    await testInfo.attach('aut-953-board-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test.describe('Schedule and delay (AUT-1859)', () => {
    // 2026-12-07 10:30 Vienna (UTC+1)
    const NOW = '2026-12-07T09:30:00.000Z'
    const scheduled = (id: string, orderNumber: string, status: string, start: string | null, end: string | null) => ({
      ...mockUnassignedOrder,
      id,
      orderNumber,
      status,
      scheduledStartAt: start,
      scheduledEndAt: end,
    })

    async function openBoardWith(page: import('@playwright/test').Page, orders: unknown[]) {
      const errors = trackErrors(page)
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        )
      }
      await setupBoardRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: orders }),
        })
      })
      await page.clock.setFixedTime(NOW)
      await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
      return errors
    }

    test('overdue, missed start, tomorrow and unplanned cards sorted by start', async ({ page }, testInfo) => {
      const errors = await openBoardWith(page, [
        scheduled('o-none', 'WO-2026-0010', 'SCHEDULED', null, null),
        scheduled('o-tomorrow', 'WO-2026-0001', 'SCHEDULED', '2026-12-08T07:00:00.000Z', null),
        scheduled('o-missed', 'WO-2026-0004', 'SCHEDULED', '2026-12-07T08:00:00.000Z', '2026-12-07T11:30:00.000Z'),
        scheduled('o-overdue', 'WO-2026-0003', 'INTAKE', '2026-12-07T07:00:00.000Z', '2026-12-07T09:00:00.000Z'),
      ])

      const overdue = page.getByTestId('workshop-order-card-o-overdue')
      await expect(overdue.getByTestId('order-schedule-window')).toHaveText('08:00–10:00')
      await expect(overdue.getByTestId('order-schedule-delay')).toHaveText('Überfällig seit 30 Min.')
      await expect(page.getByTestId('workshop-order-card-o-missed').getByTestId('order-schedule-delay')).toHaveText(
        'Start verpasst',
      )
      const tomorrow = page.getByTestId('workshop-order-card-o-tomorrow')
      await expect(tomorrow.getByTestId('order-schedule-window')).toHaveText('08.12. 08:00')
      await expect(tomorrow.getByTestId('order-schedule-delay')).toHaveCount(0)
      const none = page.getByTestId('workshop-order-card-o-none')
      await expect(none.getByTestId('order-schedule-window')).toHaveCount(0)

      const ids = await page
        .getByTestId('board-column-unassigned')
        .locator('[data-testid^="workshop-order-card-"]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))
      expect(ids).toEqual([
        'workshop-order-card-o-overdue',
        'workshop-order-card-o-missed',
        'workshop-order-card-o-tomorrow',
        'workshop-order-card-o-none',
      ])
      expect(errors, 'no console or network errors').toEqual([])
      await testInfo.attach('board-schedule-delay-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('375px: schedule and delay visible without page scroll', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 800 })
      await openBoardWith(page, [
        scheduled('o-overdue', 'WO-2026-0003', 'INTAKE', '2026-12-07T07:00:00.000Z', '2026-12-07T09:00:00.000Z'),
      ])
      await expect(page.getByTestId('order-schedule-delay')).toBeVisible()
      await expectNoPageScroll(page)
      await testInfo.attach('board-schedule-delay-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('empty state: orders without schedule show no window or delay', async ({ page }, testInfo) => {
      await openBoardWith(page, [scheduled('o-none', 'WO-2026-0010', 'SCHEDULED', null, null)])
      await expect(page.getByTestId('workshop-order-card-o-none')).toBeVisible()
      await expect(page.getByTestId('order-schedule-window')).toHaveCount(0)
      await expect(page.getByTestId('order-schedule-delay')).toHaveCount(0)
      await testInfo.attach('board-schedule-unplanned-de', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })

  test.describe('Handover of an order with started work', () => {
    const SECOND_MECHANIC_ID = 'emp-mech-002'

    // AC "no new console or network errors": every test of this block fails on any console error, page error or 4xx/5xx
    // response, except the 409 the server-confirmation test provokes on purpose.
    let problems: string[] = []
    let allowedStatus: number | null = null

    test.beforeEach(({ page }) => {
      problems = []
      allowedStatus = null
      page.on('console', (message) => {
        const isAllowedFailedLoad = allowedStatus !== null && message.text().includes(`status of ${allowedStatus}`)
        if (message.type() === 'error' && !isAllowedFailedLoad) problems.push(`console: ${message.text()}`)
      })
      page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
      page.on('response', (response) => {
        if (response.status() >= 400 && response.status() !== allowedStatus) {
          problems.push(`${response.status()} ${response.url()}`)
        }
      })
    })

    test.afterEach(() => {
      expect(problems).toEqual([])
    })

    const STARTED_ORDER_ID = 'ws-board-started'
    const startedOrder = {
      ...mockOrder,
      id: STARTED_ORDER_ID,
      orderNumber: 'WO-2026-0004',
      status: 'IN_PROGRESS',
      tasks: [
        { id: 'task-1', title: 'Ölservice', status: 'IN_PROGRESS', mechanicId: null, lineItems: [] },
        { id: 'task-2', title: 'Bremsencheck', status: 'NOT_STARTED', mechanicId: SECOND_MECHANIC_ID, lineItems: [] },
      ],
    }

    async function setupHandoverRoutes(
      page: import('@playwright/test').Page,
      assignResponse: (body: Record<string, unknown>) => { status: number; body: Record<string, unknown> },
    ) {
      const assignBodies: Record<string, unknown>[] = []
      let boardOrder = startedOrder
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
        route.fulfill({ json: { data: [] } }),
      )
      await page.addInitScript(() => window.localStorage.removeItem('workshop-board-view-mode'))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            mechanics: [
              mockMechanic,
              createMockEmployee({ id: SECOND_MECHANIC_ID, name: 'Florian Brandl', role: 'MECHANIC', isActive: true, sortOrder: 2 }),
            ],
            bays: [mockBay],
          }),
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [boardOrder] }) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
        const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        assignBodies.push(body)
        const result = assignResponse(body)
        if (result.status === 200) boardOrder = { ...boardOrder, mechanicId: String(body['mechanicId'] ?? '') || null }
        return route.fulfill({
          status: result.status,
          contentType: 'application/json',
          body: JSON.stringify(result.body),
        })
      })
      return assignBodies
    }

    async function openAssignMenu(page: import('@playwright/test').Page) {
      const card = page.getByTestId(`workshop-order-card-${STARTED_ORDER_ID}`)
      await card.getByRole('button', { name: workshopOrderAssignAria('WO-2026-0004') }).click()
      await page.getByTestId(`assign-mechanic-${SECOND_MECHANIC_ID}`).click()
    }

    const ok = (body: Record<string, unknown>) => ({
      status: 200,
      body: { id: body['orderId'], mechanicId: body['mechanicId'] ?? null, bayId: null, updatedAt: new Date().toISOString() },
    })

    test('WHEN a started order is moved THEN a dialog asks first, and Cancel sends nothing', async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
      const bodies = await setupHandoverRoutes(page, ok)
      await corePage.navigate('/workshop/board')

      await openAssignMenu(page)

      const dialog = page.getByTestId('board-handover-dialog')
      await expect(dialog).toContainText('Alex Novak arbeitet an „Ölservice“')
      await expect(dialog).toContainText('Florian Brandl')
      await testInfo.attach('board-handover-dialog-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByTestId('board-handover-cancel').click()
      await expect(dialog).toBeHidden()
      expect(bodies).toHaveLength(0)
      await expect(page.getByTestId('board-column-emp-mech-001')).toContainText('WO-2026-0004')
    })

    test('WHEN "Alles übergeben" is chosen THEN the order moves with handover ALL', async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
      const bodies = await setupHandoverRoutes(page, ok)
      await corePage.navigate('/workshop/board')

      await openAssignMenu(page)
      await page.getByTestId('board-handover-all').click()

      await expect.poll(() => bodies.length).toBe(1)
      expect(bodies[0]).toMatchObject({ orderId: STARTED_ORDER_ID, mechanicId: SECOND_MECHANIC_ID, handover: 'ALL' })
      await expect(page.getByTestId(`board-column-${SECOND_MECHANIC_ID}`)).toContainText('WO-2026-0004')
      await testInfo.attach('board-handover-all-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN "Nur offene Aufgaben" is chosen THEN the order moves with handover OPEN_TASKS_ONLY', async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
      const bodies = await setupHandoverRoutes(page, ok)
      await corePage.navigate('/workshop/board')

      await openAssignMenu(page)
      await page.getByTestId('board-handover-open-only').click()

      await expect.poll(() => bodies.length).toBe(1)
      expect(bodies[0]).toMatchObject({ handover: 'OPEN_TASKS_ONLY', mechanicId: SECOND_MECHANIC_ID })
      await expect(page.getByTestId(`board-column-${SECOND_MECHANIC_ID}`)).toContainText('WO-2026-0004')
      await testInfo.attach('board-handover-open-only-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the server demands confirmation (open labor time) THEN the dialog opens and the retry carries the choice', async ({ page }, testInfo) => {
      allowedStatus = 409
      const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
      const bodies = await setupHandoverRoutes(page, (body) =>
        body['handover']
          ? ok(body)
          : { status: 409, body: { code: 'WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED', message: 'confirm' } },
      )
      // The board data shows no started task: only the server knows about the open labor time.
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [{ ...startedOrder, tasks: [] }] }),
        }),
      )
      await corePage.navigate('/workshop/board')

      await openAssignMenu(page)
      await expect(page.getByTestId('board-handover-dialog')).toBeVisible()
      expect(bodies).toHaveLength(1)

      await page.getByTestId('board-handover-all').click()
      await expect.poll(() => bodies.length).toBe(2)
      expect(bodies[1]).toMatchObject({ handover: 'ALL' })
      await testInfo.attach('board-handover-server-confirmation-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN a task belongs to another mechanic THEN the card names that mechanic', async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
      await setupHandoverRoutes(page, ok)
      await corePage.navigate('/workshop/board')

      await expect(page.getByTestId(`order-card-task-mechanics-${STARTED_ORDER_ID}`)).toHaveText(
        'Aufgaben bei: Florian Brandl',
      )
      await testInfo.attach('board-card-task-mechanics-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the handover dialog opens at 375px THEN it fits without page scroll and buttons are 44px high', async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
      await page.setViewportSize({ width: 375, height: 800 })
      await setupHandoverRoutes(page, ok)
      await corePage.navigate('/workshop/board')

      await openAssignMenu(page)
      await expect(page.getByTestId('board-handover-dialog')).toBeVisible()
      for (const id of ['board-handover-cancel', 'board-handover-open-only', 'board-handover-all']) {
        const box = await page.getByTestId(id).boundingBox()
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
      }
      await expectNoPageScroll(page)
      await testInfo.attach('board-handover-dialog-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
})

test.describe('AUT-1035: Workshop board touch drag-and-drop', () => {
  test.use({ hasTouch: true })

  const MECHANIC_1_ID = 'emp-mech-001'
  const MECHANIC_2_ID = 'emp-mech-002'
  const ORDER_1_ID = 'ws-touch-001'
  const ORDER_2_ID = 'ws-touch-002'

  function createTouchBoardData(extraMechanicsCount = 0) {
    const mechanics = [
      createMockEmployee({
        id: MECHANIC_1_ID,
        name: 'Alex Novak',
        role: 'MECHANIC',
        isActive: true,
        sortOrder: 1,
      }),
      createMockEmployee({
        id: MECHANIC_2_ID,
        name: 'Grok Bot',
        role: 'MECHANIC',
        isActive: true,
        sortOrder: 2,
      }),
      ...Array.from({ length: extraMechanicsCount }, (_, index) =>
        createMockEmployee({
          id: `emp-mech-extra-${index + 1}`,
          name: `Extra Mech ${index + 1}`,
          role: 'MECHANIC',
          isActive: true,
          sortOrder: index + 3,
        }),
      ),
    ]

    const orders = [
      {
        id: ORDER_1_ID,
        orderNumber: 'WO-2026-0101',
        status: 'INTAKE',
        customer: {
          id: 'cust-t1',
          type: 'PRIVATE',
          firstName: 'John',
          lastName: 'Doe',
          companyName: null,
        },
        vehicle: {
          id: 'veh-t1',
          make: 'Skoda',
          model: 'Octavia',
          year: 2020,
          plate: 'SK-2020-OCT',
        },
        mechanicId: MECHANIC_1_ID,
        bayId: null,
        stagingLocationId: null,
        partsStatus: 'READY',
        tasks: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: ORDER_2_ID,
        orderNumber: 'WO-2026-0102',
        status: 'SCHEDULED',
        customer: {
          id: 'cust-t2',
          type: 'PRIVATE',
          firstName: 'Maria',
          lastName: 'Müller',
          companyName: null,
        },
        vehicle: {
          id: 'veh-t2',
          make: 'VW',
          model: 'Golf',
          year: 2022,
          plate: 'VW-2022-GLF',
        },
        mechanicId: null,
        bayId: null,
        stagingLocationId: null,
        partsStatus: 'NO_PARTS',
        tasks: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]

    return { mechanics, orders }
  }

  async function setupTouchBoard(
    page: import('@playwright/test').Page,
    options?: { extraMechanicsCount?: number; orderOneMechanicId?: string },
  ) {
    const { mechanics, orders } = createTouchBoardData(options?.extraMechanicsCount ?? 0)
    let boardOrders = structuredClone(orders).map((order) =>
      options?.orderOneMechanicId && order.id === ORDER_1_ID
        ? { ...order, mechanicId: options.orderOneMechanicId }
        : order,
    )
    let assignCalls = 0
    let lastAssignPayload: Record<string, unknown> | null = null

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mechanics, bays: [] }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: boardOrders }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), async (route) => {
      assignCalls += 1
      const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
      lastAssignPayload = body
      boardOrders = boardOrders.map((order) =>
        order.id === body['orderId']
          ? { ...order, mechanicId: (body['mechanicId'] as string | null) ?? null, bayId: null }
          : order,
      )
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: body['orderId'],
          mechanicId: body['mechanicId'] ?? null,
          bayId: body['bayId'] ?? null,
          updatedAt: new Date().toISOString(),
        }),
      })
    })

    await page.addInitScript(() => {
      window.localStorage.setItem('acp:sidebar-collapsed', 'true')
      window.localStorage.removeItem('workshop-board-view-mode')
    })

    return {
      getAssignCalls: () => assignCalls,
      getLastAssignPayload: () => lastAssignPayload,
    }
  }

  test('WHEN a user on a touch device long-presses an order card (~250 ms) and moves it to another column THEN the order moves to that column and the toast appears', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 1400 })
    const tracker = await setupTouchBoard(page)
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const card = page
      .getByTestId(`board-column-${MECHANIC_1_ID}`)
      .getByTestId(`workshop-order-card-${ORDER_1_ID}`)
    const targetColumn = page.getByTestId(`board-column-${MECHANIC_2_ID}`)
    await expect(card).toBeVisible()
    await expect(targetColumn).toBeVisible()

    const cardBox = (await card.boundingBox())!
    const targetBox = (await targetColumn.boundingBox())!
    const startPoint = { x: cardBox.x + cardBox.width / 3, y: cardBox.y + cardBox.height / 2 }
    const endPoint = { x: targetBox.x + targetBox.width / 2, y: targetBox.y + 60 }

    const touch = await TouchGestureClient.create(page)
    try {
      await touch.start(startPoint)
      // Wait for the 250ms TouchSensor activation to put the source card into placeholder state.
      await expect(card).toHaveClass(/invisible/, { timeout: 2000 })

      const assignPromise = page.waitForResponse(
        (response) =>
          response.url().includes('/api/workshop/board/assign') &&
          response.request().method() === 'PATCH',
      )
      await touch.move(startPoint, endPoint, 10)
      await touch.end()
      await assignPromise
    } finally {
      await touch.dispose()
    }

    expect(tracker.getAssignCalls()).toBe(1)
    expect(tracker.getLastAssignPayload()).toMatchObject({
      orderId: ORDER_1_ID,
      mechanicId: MECHANIC_2_ID,
    })
    await expect(targetColumn.getByTestId(`workshop-order-card-${ORDER_1_ID}`)).toBeVisible()
    await expect(page.getByText(DE_WORKSHOP.board.technicianAssigned)).toBeVisible()
    await testInfo.attach('aut-1035-board-touch-longpress-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN the target column is horizontally scrolled out of view THEN dragging to the edge auto-scrolls and the drop succeeds', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    const tracker = await setupTouchBoard(page, { extraMechanicsCount: 4 })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const card = page
      .getByTestId('board-column-unassigned')
      .getByTestId(`workshop-order-card-${ORDER_2_ID}`)
    const targetColumn = page.getByTestId('board-column-emp-mech-extra-4')
    await expect(card).toBeVisible()

    const scrollRegion = page.getByTestId('horizontal-scroll-area').getByRole('region')
    const scrollBox = (await scrollRegion.boundingBox())!
    const cardBox = (await card.boundingBox())!
    const startPoint = { x: cardBox.x + cardBox.width / 3, y: cardBox.y + cardBox.height / 2 }
    const rightEdgePoint = { x: scrollBox.x + scrollBox.width - 12, y: scrollBox.y + 120 }

    // Unassigned stays pinned left; the last mechanic column starts scrolled out of view to the right.
    const initialTargetBox = await targetColumn.boundingBox()
    expect(initialTargetBox && initialTargetBox.x >= scrollBox.x + scrollBox.width).toBe(true)

    const touch = await TouchGestureClient.create(page)
    try {
      await touch.start(startPoint)
      await expect(card).toHaveClass(/invisible/, { timeout: 2000 })
      await touch.move(startPoint, rightEdgePoint, 10)

      // Wait for dnd-kit auto-scroll to bring the off-screen target column into the scroll viewport.
      await expect
        .poll(async () => {
          const box = await targetColumn.boundingBox()
          return box ? box.x + box.width / 2 < scrollBox.x + scrollBox.width : false
        })
        .toBe(true)
      // Auto-scroll keeps running while the finger rests in the edge zone, and the board snaps (snap-mandatory)
      // when it stops: measure the drop point only once the scroll position has settled.
      await expectScrollSettled(scrollRegion)

      const visibleTargetBox = (await targetColumn.boundingBox())!
      const dropPoint = {
        x: Math.min(visibleTargetBox.x + visibleTargetBox.width / 2, scrollBox.x + scrollBox.width - 20),
        y: visibleTargetBox.y + 80,
      }

      const assignPromise = page.waitForResponse(
        (response) =>
          response.url().includes('/api/workshop/board/assign') &&
          response.request().method() === 'PATCH',
      )
      await touch.move(rightEdgePoint, dropPoint, 6)
      await touch.end()
      await assignPromise
    } finally {
      await touch.dispose()
    }

    expect(tracker.getAssignCalls()).toBe(1)
    expect(tracker.getLastAssignPayload()).toMatchObject({
      orderId: ORDER_2_ID,
      mechanicId: 'emp-mech-extra-4',
    })
    await expect(targetColumn.getByTestId(`workshop-order-card-${ORDER_2_ID}`)).toBeVisible()
    await testInfo.attach('aut-1035-board-touch-autoscroll-1024', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1865: WHEN a card from the last mechanic is dropped on the pinned unassigned lane after scrolling right THEN it is unassigned', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    const lastMechanicId = 'emp-mech-extra-4'
    const tracker = await setupTouchBoard(page, {
      extraMechanicsCount: 4,
      orderOneMechanicId: lastMechanicId,
    })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const scrollRegion = page.getByTestId('horizontal-scroll-area').getByRole('region')
    await scrollRegion.evaluate((el) => {
      el.scrollLeft = el.scrollWidth
    })
    // The scroller uses smooth scrolling: wait until it has settled at the far right.
    await expect
      .poll(() => scrollRegion.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft < 2))
      .toBe(true)
    const card = page
      .getByTestId(`board-column-${lastMechanicId}`)
      .getByTestId(`workshop-order-card-${ORDER_1_ID}`)
    const pinned = page.getByTestId('board-column-unassigned')
    await expect(card).toBeInViewport()
    await expect(pinned).toBeInViewport({ ratio: 1 })

    const cardBox = (await card.boundingBox())!
    const pinnedBox = (await pinned.boundingBox())!
    const startPoint = { x: cardBox.x + cardBox.width / 3, y: cardBox.y + cardBox.height / 2 }
    const dropPoint = { x: pinnedBox.x + pinnedBox.width / 2, y: pinnedBox.y + 80 }

    const touch = await TouchGestureClient.create(page)
    try {
      await touch.start(startPoint)
      await expect(card).toHaveClass(/invisible/, { timeout: 2000 })
      const assignPromise = page.waitForResponse(
        (response) =>
          response.url().includes('/api/workshop/board/assign') &&
          response.request().method() === 'PATCH',
      )
      await touch.move(startPoint, dropPoint, 12)
      await touch.end()
      await assignPromise
    } finally {
      await touch.dispose()
    }

    expect(tracker.getAssignCalls()).toBe(1)
    expect(tracker.getLastAssignPayload()).toMatchObject({ orderId: ORDER_1_ID, mechanicId: null })
    await expect(pinned.getByTestId(`workshop-order-card-${ORDER_1_ID}`)).toBeVisible()
    await testInfo.attach('aut-1865-board-drop-on-pinned-unassigned-de-1024', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a user swipes quickly over the board without holding THEN the board scrolls and no drag starts', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 600 })
    const tracker = await setupTouchBoard(page, { extraMechanicsCount: 4 })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const sourceColumn = page.getByTestId(`board-column-${MECHANIC_1_ID}`)
    const card = sourceColumn.getByTestId(`workshop-order-card-${ORDER_1_ID}`)
    await expect(card).toBeVisible()
    // The toolbar and the leading unassigned lane push the mechanic lane down; start the swipe with the card on screen.
    await card.scrollIntoViewIfNeeded()

    const cardBox = (await card.boundingBox())!
    const scrollBefore = await page.evaluate(() => window.scrollY)

    const touch = await TouchGestureClient.create(page)
    try {
      await touch.swipe(
        { x: cardBox.x + cardBox.width / 3, y: cardBox.y + cardBox.height / 2 },
        { x: cardBox.x + cardBox.width / 3, y: cardBox.y + cardBox.height / 2 - 80 },
        8,
      )
    } finally {
      await touch.dispose()
    }

    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore)
    expect(tracker.getAssignCalls()).toBe(0)
    const cardAfterSwipe = sourceColumn.getByTestId(`workshop-order-card-${ORDER_1_ID}`)
    await expect(cardAfterSwipe).toBeVisible()
    const cardBoxAfter = (await cardAfterSwipe.boundingBox())!
    expect(cardBoxAfter.y).toBeGreaterThanOrEqual(0)
    expect(cardBoxAfter.y + cardBoxAfter.height).toBeLessThanOrEqual(600)
    await testInfo.attach('aut-1035-board-touch-swipe-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a user touches the grip button THEN the drag starts without the long-press delay', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 1400 })
    const tracker = await setupTouchBoard(page)
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const sourceColumn = page.getByTestId(`board-column-${MECHANIC_1_ID}`)
    const card = sourceColumn.getByTestId(`workshop-order-card-${ORDER_1_ID}`)
    const grip = card.getByRole('button', { name: workshopOrderMoveAria('WO-2026-0101') })
    const targetColumn = page.getByTestId(`board-column-${MECHANIC_2_ID}`)
    await expect(grip).toBeVisible()
    await expect(targetColumn).toBeVisible()

    const gripBox = (await grip.boundingBox())!
    const targetBox = (await targetColumn.boundingBox())!
    const startPoint = { x: gripBox.x + gripBox.width / 2, y: gripBox.y + gripBox.height / 2 }
    const endPoint = { x: targetBox.x + targetBox.width / 2, y: targetBox.y + 60 }

    const touch = await TouchGestureClient.create(page)
    try {
      const assignPromise = page.waitForResponse(
        (response) =>
          response.url().includes('/api/workshop/board/assign') &&
          response.request().method() === 'PATCH',
      )
      const touchStartAt = Date.now()
      await touch.start(startPoint)
      // Grip touches bypass the 250ms TouchSensor delay, so the card enters drag state immediately.
      await expect(card).toHaveClass(/invisible/, { timeout: 200 })
      expect(Date.now() - touchStartAt).toBeLessThan(250)

      await touch.move(startPoint, endPoint, 10)
      await touch.end()
      await assignPromise
    } finally {
      await touch.dispose()
    }

    expect(tracker.getAssignCalls()).toBe(1)
    expect(tracker.getLastAssignPayload()).toMatchObject({
      orderId: ORDER_1_ID,
      mechanicId: MECHANIC_2_ID,
    })
    await expect(targetColumn.getByTestId(`workshop-order-card-${ORDER_1_ID}`)).toBeVisible()
    await testInfo.attach('aut-1035-board-touch-grip-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a user taps an order card THEN no assign mutation is sent', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const tracker = await setupTouchBoard(page)
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')

    const sourceColumn = page.getByTestId(`board-column-${MECHANIC_1_ID}`)
    const card = sourceColumn.getByTestId(`workshop-order-card-${ORDER_1_ID}`)
    await expect(card).toBeVisible()

    await card.tap()

    expect(tracker.getAssignCalls()).toBe(0)
    await expect(sourceColumn.getByTestId(`workshop-order-card-${ORDER_1_ID}`)).toBeVisible()
    await testInfo.attach('aut-1035-board-touch-tap-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1114: WorkshopBoard chunk fallback', () => {
  test('Scenario 7: first navigation to /workshop/board with delayed chunk keeps shell visible and shows board skeleton instead of PageLoader', async ({ page }, testInfo) => {
    let releaseBoardChunk!: () => void
    const boardChunkGate = new Promise<void>((resolve) => {
      releaseBoardChunk = resolve
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mechanics: [], bays: [] }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      }),
    )

    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/dashboard')

    await page.route(/\/assets\/WorkshopBoard-.*\.js$/, async (route) => {
      await boardChunkGate
      await route.continue()
    })

    const navLink = page.getByRole('link', { name: 'Werkstattboard', exact: true })
    await navLink.scrollIntoViewIfNeeded()
    await expect(navLink).toBeVisible()
    await navLink.click()

    await expect(page).toHaveURL(/\/workshop\/board/)
    const skeleton = page.locator('#main-content [role="status"][aria-busy="true"]').first()
    await expect(skeleton).toBeVisible()
    await expect(skeleton.locator('.animate-pulse').first()).toBeVisible()
    await expect(page.getByText('Auto Core wird geladen…')).not.toBeVisible()

    await testInfo.attach('aut-1114-board-chunk-skeleton-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(skeleton).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1114-board-chunk-skeleton-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    releaseBoardChunk()
    await expect(page.getByRole('heading', { level: 1, name: DE_WORKSHOP.board.title })).toBeVisible({
      timeout: 15_000,
    })
  })
})
