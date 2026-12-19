import { test, expect, type Page, type Locator, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoCriticalA11yViolations } from './utils/a11y'
import { createMockBay, createMockEmployee } from './utils/mock-factories'
import { DE_WORKSHOP, workshopOrderAssignAria } from './helpers/de-workshop'

const MECHANIC_IDS = ['emp-mech-001', 'emp-mech-002', 'emp-mech-003']
const BAY_ID = 'bay-001'
const ORDER_IDS = ['ws-board-001', 'ws-board-002', 'ws-board-003']

function buildBoardPayload() {
  const mechanics = MECHANIC_IDS.map((id, index) =>
    createMockEmployee({
      id,
      name: `Mechanic ${index + 1}`,
      role: 'MECHANIC',
      isActive: true,
      sortOrder: index + 1,
    }),
  )

  const orders = ORDER_IDS.map((id, index) => ({
    id,
    orderNumber: `WO-2026-10${index + 1}`,
    status: 'INTAKE',
    customer: {
      id: `cust-${index}`,
      type: 'PRIVATE',
      firstName: 'Pilot',
      lastName: `Customer ${index + 1}`,
      companyName: null,
    },
    vehicle: {
      id: `veh-${index}`,
      make: index === 0 ? 'Mercedes-Benz' : 'Skoda',
      model: index === 0 ? 'Sprinter' : 'Octavia',
      year: index === 0 ? 2018 : 2020,
      plate: index === 0 ? 'GR-123AB' : `SK-20-${index}`,
    },
    mechanicId: index === 0 ? MECHANIC_IDS[0] : null,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'READY',
    tasks: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }))

  return {
    resources: {
      mechanics,
      bays: [
        createMockBay({
          id: BAY_ID,
          name: 'Bay 01',
          isActive: true,
          sortOrder: 1,
        }),
      ],
    },
    board: { data: orders },
  }
}

async function setupTabletBoard(page: Page) {
  const { resources, board } = buildBoardPayload()

  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(resources),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(board),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: ORDER_IDS[1],
        mechanicId: MECHANIC_IDS[1],
        bayId: null,
        updatedAt: new Date().toISOString(),
      }),
    })
  })
}

/** Errors of the board flow: page errors plus failures of /api/workshop (unmocked shell endpoints are out of scope). */
function collectBrowserErrors(page: Page): string[] {
  const errors: string[] = []
  const isWorkshop = (url: string) => url.includes('/api/workshop')
  page.on('console', (msg) => {
    const url = msg.location().url
    if (msg.type() === 'error' && (!url.includes('/api/') || isWorkshop(url))) {
      errors.push(`console: ${msg.text()}`)
    }
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => {
    if (isWorkshop(request.url())) errors.push(`requestfailed: ${request.url()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && isWorkshop(response.url())) {
      errors.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  return errors
}

async function openBoardAtViewport(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.addInitScript(() => {
    window.localStorage.setItem('acp:sidebar-collapsed', 'true')
    window.localStorage.removeItem('workshop-board-view-mode')
  })
  const corePage = new AutoCorePage(page, DE_WORKSHOP.board.title)
  await setupTabletBoard(page)
  await corePage.navigate('/workshop/board')
  await expect(page.getByRole('heading', { name: DE_WORKSHOP.board.title })).toBeVisible()
}

const COLUMN_TEST_IDS = [
  ...MECHANIC_IDS.map((id) => `board-column-${id}`),
  'board-column-unassigned',
]

async function isLocatorInViewport(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return (
      rect.bottom > 0 &&
      rect.top < window.innerHeight &&
      rect.right > 0 &&
      rect.left < window.innerWidth
    )
  })
}

async function scrollColumnIntoViewport(page: Page, columnTestId: string) {
  const column = page.getByTestId(columnTestId)
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (await isLocatorInViewport(column)) return
    const scrollRight = page.getByTestId('workshop-board-scroll-right')
    if (!(await scrollRight.isVisible())) break
    await scrollRight.click()
  }
  await expect(column).toBeInViewport()
}

async function expectAllColumnsInViewport(page: Page) {
  for (const testId of COLUMN_TEST_IDS) {
    await scrollColumnIntoViewport(page, testId)
  }
}

async function expectNoOverlappingColumnHeaders(page: Page) {
  const boxes = await page
    .locator('[data-testid^="board-column-"]')
    .evaluateAll((elements) =>
      elements.map((el) => {
        const rect = el.getBoundingClientRect()
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
      }),
    )

  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]
      const b = boxes[j]
      const overlapsVertically = a.top < b.bottom && b.top < a.bottom
      const overlapsHorizontally = a.left < b.right && b.left < a.right
      expect(
        overlapsVertically && overlapsHorizontally,
        `Columns ${i} and ${j} overlap`,
      ).toBe(false)
    }
  }
}

async function expectNoHorizontalPageOverflow(page: Page) {
  const sizes = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(sizes.scrollWidth).toBeLessThanOrEqual(sizes.clientWidth + 1)
}

async function expectScrollControlsDoNotOverlapCard(page: Page, card: Locator) {
  const scrollRight = page.getByTestId('workshop-board-scroll-right')
  if (!(await scrollRight.isVisible())) return

  const buttonBox = await scrollRight.boundingBox()
  expect(buttonBox).not.toBeNull()
  const overlapsCard = await card.evaluate((el, btn) => {
    const cardRect = el.getBoundingClientRect()
    const b = btn as { x: number; y: number; width: number; height: number }
    const btnRight = b.x + b.width
    const btnBottom = b.y + b.height
    return !(
      btnRight < cardRect.left ||
      b.x > cardRect.right ||
      btnBottom < cardRect.top ||
      b.y > cardRect.bottom
    )
  }, buttonBox!)
  expect(overlapsCard).toBe(false)
}

async function exerciseAssignWithKeyboard(page: Page) {
  await scrollColumnIntoViewport(page, 'board-column-unassigned')
  const card = page.getByTestId(`workshop-order-card-${ORDER_IDS[1]}`)
  await card.scrollIntoViewIfNeeded()
  const assignButton = page.getByRole('button', { name: workshopOrderAssignAria('WO-2026-102') })
  await expect(assignButton).toBeInViewport()

  const box = await assignButton.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(24)
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(24)

  await assignButton.focus()
  await expect(assignButton).toBeFocused()
  await page.keyboard.press('Enter')
  const menuItem = page.getByTestId(`assign-mechanic-${MECHANIC_IDS[1]}`)
  await expect(menuItem).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
}

async function exerciseAssignWithTouch(page: Page, testInfo?: TestInfo) {
  await scrollColumnIntoViewport(page, 'board-column-unassigned')
  const card = page.getByTestId(`workshop-order-card-${ORDER_IDS[1]}`)
  await card.scrollIntoViewIfNeeded()
  const assignButton = page.getByRole('button', { name: workshopOrderAssignAria('WO-2026-102') })
  await expect(assignButton).toBeInViewport()
  await assignButton.tap({ force: true })
  const menuItem = page.getByTestId(`assign-mechanic-${MECHANIC_IDS[1]}`)
  await expect(menuItem).toBeVisible()
  if (testInfo) {
    await testInfo.attach('aut-1865-assign-menu-open-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  }
  await menuItem.tap()
  if (testInfo) {
    await expect(page.getByText(DE_WORKSHOP.board.movedToast)).toBeVisible()
    await testInfo.attach('aut-1865-assigned-toast-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  }
}

async function waitForAssignToastToClear(page: Page) {
  const toast = page.getByText(DE_WORKSHOP.board.movedToast)
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCount(0, { timeout: 10_000 })
}

async function reloadBoard(page: Page) {
  await setupTabletBoard(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: DE_WORKSHOP.board.title })).toBeVisible()
}

async function expectUnassignedColumnFirst(page: Page, width: number, testInfo: TestInfo) {
  const column = page.getByTestId('board-column-unassigned')
  await expect(column).toBeInViewport({ ratio: 1 })
  const box = await column.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(width)

  const firstColumnId = await page
    .locator('[data-testid^="board-column-"]')
    .first()
    .getAttribute('data-testid')
  expect(firstColumnId).toBe('board-column-unassigned')
  await expect(page.getByTestId('board-unassigned-count')).toHaveText('2')

  await testInfo.attach(`board-unassigned-first-de-${width}`, {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
}

// 1024×768 and 768×1024 check the unassigned column as the first step of the AUT-489 tablet journeys below.
const UNASSIGNED_VIEWPORTS = [{ width: 1440, height: 900 }]

test.describe('AUT-1865: unassigned column first and visible without scrolling', () => {
  test.use({ hasTouch: true })
  for (const { width, height } of UNASSIGNED_VIEWPORTS) {
    test(`${width}×${height} — unassigned column is fully inside the viewport and first`, async ({
      page,
    }, testInfo) => {
      const browserErrors = collectBrowserErrors(page)
      await openBoardAtViewport(page, width, height)
      await expectUnassignedColumnFirst(page, width, testInfo)
      expect(browserErrors).toEqual([])
    })
  }
})

test.describe('AUT-489: Workshop board at 768px tablet', () => {
  test.use({ hasTouch: true })
  test('AUT-2413: WHEN the board is measured at 768×1024 with touch THEN the view toggle options are at least 44px high', async ({ page }, testInfo) => {
    const browserErrors = collectBrowserErrors(page)
    await openBoardAtViewport(page, 768, 1024)
    const options = page.getByRole('radio')
    const count = await options.count()
    expect(count).toBeGreaterThanOrEqual(2)
    for (let index = 0; index < count; index += 1) {
      const box = await options.nth(index).boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    await testInfo.attach('aut-2413-board-view-toggle-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    expect(browserErrors).toEqual([])
  })

  test('768×1024 — stacked columns reachable, no overlap, assign actions work, axe passes', async ({
    page,
  }, testInfo) => {
    const browserErrors = collectBrowserErrors(page)
    await openBoardAtViewport(page, 768, 1024)

    await test.step('unassigned column is fully inside the viewport and first (768×1024)', async () => {
      await expectUnassignedColumnFirst(page, 768, testInfo)
      expect(browserErrors).toEqual([])
    })

    await test.step('stacked columns reachable, no overlap, assign actions work, axe passes', async () => {
      // Columns stack vertically at 768px, so they are reached by scrolling the page, not by a horizontal
      // scroller: every lane must fit the screen width and be reachable by vertical scroll.
      for (const testId of COLUMN_TEST_IDS) {
        const column = page.getByTestId(testId)
        await column.scrollIntoViewIfNeeded()
        await expect(column).toBeInViewport()
        const box = await column.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(768)
      }
      await expectNoOverlappingColumnHeaders(page)

      // No scrolling before the first assign: the unassigned lane is already fully in view at the top.
      await page.evaluate(() => window.scrollTo(0, 0))
      await expect(page.getByTestId('board-column-unassigned')).toBeInViewport({ ratio: 1 })
      const scrollYBefore = await page.evaluate(() => window.scrollY)
      await exerciseAssignWithTouch(page, testInfo)
      expect(await page.evaluate(() => window.scrollY)).toBe(scrollYBefore)
      await reloadBoard(page)
      await exerciseAssignWithKeyboard(page)
      await waitForAssignToastToClear(page)
      await expectNoCriticalA11yViolations(page)
      expect(browserErrors).toEqual([])
    })
  })

  test('1024×768 — horizontal scroll reaches all columns, actions work, axe passes', async ({
    page,
  }, testInfo) => {
    const browserErrors = collectBrowserErrors(page)
    await openBoardAtViewport(page, 1024, 768)

    await test.step('unassigned column is fully inside the viewport and first (1024×768)', async () => {
      await expectUnassignedColumnFirst(page, 1024, testInfo)
      expect(browserErrors).toEqual([])
    })

    await test.step('horizontal scroll reaches all columns, actions work, axe passes', async () => {
      await expect(page.getByTestId('workshop-board-scroll-controls')).toBeVisible()
      await expectAllColumnsInViewport(page)
      await expectNoOverlappingColumnHeaders(page)

      const firstCard = page.getByTestId(`workshop-order-card-${ORDER_IDS[0]}`)
      await expect(firstCard).toBeInViewport()
      await expectScrollControlsDoNotOverlapCard(page, firstCard)

      await exerciseAssignWithTouch(page)
      await reloadBoard(page)
      await exerciseAssignWithKeyboard(page)
      await waitForAssignToastToClear(page)
      await expectNoCriticalA11yViolations(page)
    })
  })

  test('320px reflow (400% zoom equivalent) does not scroll the page horizontally', async ({
    page,
  }) => {
    await openBoardAtViewport(page, 320, 800)
    await expectNoHorizontalPageOverflow(page)
  })
})
