import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { DE_SHELL } from './helpers/de-shell'
import { createMockBay, createMockEmployee, createMockInventoryItem, createMockListResponse } from './utils/mock-factories'
import { DE_INVENTORY } from './helpers/de-inventory'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock'

/**
 * AUT-2483: below 1280 px the workshop board and planner start with the sidebar as an icon rail.
 * Other pages keep the 1024 px rule, and a manual choice wins everywhere.
 */

const MECHANIC_IDS = ['emp-mech-001', 'emp-mech-002', 'emp-mech-003']

function sidebar(page: Page) {
  return page.locator('[data-slot="sidebar"]')
}

function trigger(page: Page) {
  return page.locator('[data-sidebar="trigger"]')
}

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function mockWorkshop(page: Page) {
  const bay = createMockBay({ id: 'bay-001', name: 'Bay 01', isActive: true, sortOrder: 1 })
  const mechanics = MECHANIC_IDS.map((id, index) =>
    createMockEmployee({ id, name: `Mechanic ${index + 1}`, role: 'MECHANIC', isActive: true, sortOrder: index + 1 }),
  )
  await json(page, '/api/workshop/resources', { mechanics, bays: [bay] })
  await json(page, '/api/workshop/board/active', { data: [] })
  const openings = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    isClosed: weekday === 7,
    openTime: '07:30',
    closeTime: '17:00',
  }))
  await json(page, '/api/workshop/settings', {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    holidayCountryIso: 'AT',
    holidaySubdivisionCode: null,
    openingHours: openings,
  })
  await json(page, '/api/workshop/planner', {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: { from: '2026-08-21T05:30:00.000Z', to: '2026-08-22T05:30:00.000Z' },
    bays: [bay],
    openings,
    holidays: [],
    employeesAway: [],
    bookings: [],
  })
}

async function visibleColumns(page: Page) {
  return page.locator('[data-testid^="board-column-"]').evaluateAll(
    (nodes) =>
      nodes.filter((node) => {
        const rect = node.getBoundingClientRect()
        return rect.left >= 0 && rect.right <= window.innerWidth + 1
      }).length,
  )
}

async function attach(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function openBoard(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 })
  await mockWorkshop(page)
  await page.goto('/workshop/board')
  await expect(page.getByRole('heading', { name: DE_WORKSHOP.board.title })).toBeVisible()
}

test.describe('AUT-2483: workshop sidebar auto-collapse', () => {
  test('WHEN the board opens at 1024 px without a choice THEN the sidebar is an icon rail and more columns are visible than with it open', async ({ page }, testInfo) => {
    await openBoard(page, 1024)
    await expect(sidebar(page)).toHaveAttribute('data-state', 'collapsed')
    const collapsedColumns = await visibleColumns(page)
    await attach(page, testInfo, 'workshop-board-sidebar-collapsed-de-1024')

    await trigger(page).click()
    await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded')
    await expect.poll(() => visibleColumns(page)).toBeLessThan(collapsedColumns)
    await attach(page, testInfo, 'workshop-board-sidebar-expanded-de-1024')
  })

  test('WHEN the planner opens at 1279 px without a choice THEN the sidebar is an icon rail', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1279, height: 800 })
    await mockWorkshop(page)
    await page.goto('/workshop/planner')
    await expect(page.getByRole('heading', { name: DE_WORKSHOP.planner.page.title })).toBeVisible()
    await expect(sidebar(page)).toHaveAttribute('data-state', 'collapsed')
    await attach(page, testInfo, 'workshop-planner-sidebar-collapsed-de-1279')
  })

  test('WHEN the user expands the sidebar on the board and goes to the planner and back THEN it stays expanded', async ({ page }, testInfo) => {
    await openBoard(page, 1024)
    await trigger(page).click()
    await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded')

    await page.getByRole('link', { name: DE_WORKSHOP.planner.page.title, exact: true }).first().click()
    await expect(page).toHaveURL(/\/workshop\/planner/)
    await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded')
    await expect(page.getByRole('heading', { name: DE_WORKSHOP.planner.page.title })).toBeVisible()
    await attach(page, testInfo, 'workshop-planner-manual-expand-kept-de-1024')

    await page.getByRole('link', { name: DE_WORKSHOP.board.title, exact: true }).first().click()
    await expect(page).toHaveURL(/\/workshop\/board/)
    await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded')
  })

  test('WHEN the board opens at 1280 px THEN the sidebar stays expanded', async ({ page }, testInfo) => {
    await openBoard(page, 1280)
    await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded')
    await attach(page, testInfo, 'workshop-board-sidebar-expanded-de-1280')
  })

  test('WHEN /customers opens at 1024 px THEN the sidebar keeps its old expanded state', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 800 })
    await json(page, '/api/me/sites', [])
    await json(page, '/api/saved-views', [])
    await json(page, '/api/labor/price-groups', { data: [] })
    await json(page, '/api/parts-price-groups', [])
    await json(page, '/api/customers/capped-count', { count: 0, isCapped: false })
    await json(page, '/api/customers', createMockListResponse([]))
    await page.goto('/customers')
    await expect(page.getByRole('heading', { name: DE_SHELL.modules.customers, exact: true })).toBeVisible()
    await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded')
    await attach(page, testInfo, 'customers-sidebar-expanded-de-1024')
  })

  test('WHEN /inventory opens at 1024 px THEN the sidebar is expanded as before', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 800 })
    await mockInventoryPageChrome(page)
    await mockCursorList(page, { path: '/api/inventory', rows: [createMockInventoryItem({ id: 'item-1', sku: 'SKU-0001', name: 'Bremsscheibe 0001' })] })
    await json(page, '/api/inventory/locations', [])
    await page.goto('/inventory')
    await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible()
    await expect(page.getByText('SKU-0001').first()).toBeVisible()
    await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded')
    await attach(page, testInfo, 'inventory-sidebar-expanded-de-1024')
  })

  test('WHEN the board shows the icon rail THEN every navigation link has an accessible name and a tooltip', async ({ page }, testInfo) => {
    await openBoard(page, 1024)
    await expect(sidebar(page)).toHaveAttribute('data-state', 'collapsed')
    const links = page.getByRole('navigation', { name: DE_SHELL.mainNavigation }).getByRole('link')
    await expect(links.first()).toBeVisible()
    const count = await links.count()
    expect(count).toBeGreaterThan(0)
    for (let index = 0; index < count; index += 1) {
      await expect(links.nth(index)).toHaveAccessibleName(/\S/)
    }
    await links.first().hover()
    await expect(page.getByRole('tooltip')).toBeVisible()
    await attach(page, testInfo, 'workshop-board-icon-rail-tooltip-de-1024')
  })
})
