import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { trackErrors } from './utils/track-errors'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const DAY_MS = 24 * 60 * 60 * 1000

function orders() {
  return Array.from({ length: 24 }, (_, index) => {
    const base = createMockWorkshopOrder()
    return createMockWorkshopOrder({
      id: `order-${index}`,
      order_number: `WO-2026-${String(index + 1).padStart(4, '0')}`,
      status: index % 3 === 0 ? 'SCHEDULED' : 'IN_PROGRESS',
      customer: createMockCustomer({ first_name: 'Maximiliane', last_name: `Oberhuber-${index}` }),
      vehicle: { ...base.vehicle, plate: `W-${1000 + index}AB` },
      mechanic_id: 'mech-1',
      scheduled_start_at: new Date(Date.now() + (index % 5 === 0 ? -2 : 2) * DAY_MS).toISOString(),
    } as never)
  })
}

async function setup(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [{ id: 'mech-1', name: 'Alexander Novak' }], bays: [] } }),
  )
  await mockCursorList(page, { path: '/api/workshop/orders', rows: orders() })
  await new AutoCorePage(page, 'Order').navigate('/workshop/orders')
}

const LIST = deWorkshop.orders.list
const rows = (page: Page) => page.locator('[data-table-row="true"]')

/** Opens the list at one screen size; returns the console and network errors collected from then on. */
async function open(page: Page, width: number, height: number) {
  const errors = trackErrors(page)
  await page.setViewportSize({ width, height })
  await setup(page)
  await expect(rows(page).first()).toBeVisible()
  return errors
}

/** How many rows lie completely above `limit` (px from the top of the screen). */
async function rowsAbove(page: Page, limit: number) {
  const bottoms = await rows(page).evaluateAll((list) => list.map((row) => row.getBoundingClientRect().bottom))
  return bottoms.filter((bottom) => bottom <= limit).length
}

test.describe('AUT-4033: workshop order list layout', () => {
  test('WHEN the list opens at 1440x900 THEN at least ten orders are on screen', async ({ page }, testInfo) => {
    const errors = await open(page, 1440, 900)
    await expect.poll(() => rowsAbove(page, 900)).toBeGreaterThanOrEqual(10)
    expect(errors).toEqual([])
    await testInfo.attach('order-list-layout-ten-rows-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the list opens at 768x1024 THEN status, appointment and mechanic show without sideways scrolling', async ({ page }, testInfo) => {
    const errors = await open(page, 768, 1024)
    for (const column of ['status', 'scheduledStartAt', 'mechanicId']) {
      await expect(rows(page).first().locator(`[data-column-id="${column}"]`)).toBeInViewport({ ratio: 1 })
    }
    expect(errors).toEqual([])
    await testInfo.attach('order-list-layout-tablet-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the list opens at 390x844 THEN two cards are on screen above the bottom bar', async ({ page }, testInfo) => {
    const errors = await open(page, 390, 844)
    const bar = page.getByRole('navigation').last()
    await expect.poll(async () => rowsAbove(page, (await bar.boundingBox())?.y ?? 0)).toBeGreaterThanOrEqual(2)
    expect(errors).toEqual([])
    await testInfo.attach('order-list-layout-phone-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the list menu is used with the keyboard THEN save, dashboard, export and columns are reachable', async ({ page }, testInfo) => {
    const errors = await open(page, 1440, 900)
    const menu = page.getByRole('button', { name: deCommon.peek.moreActions })
    await expect(page.getByRole('button', { name: deCommon.dataTable.exportCsv })).toBeHidden()
    await menu.focus()
    await page.keyboard.press('Enter')
    const entries = [
      page.getByRole('button', { name: deCommon.savedViews.saveAria.replace('{{title}}', LIST.saveViewTitle) }),
      page.getByRole('button', { name: deCommon.dashboard.addToDashboard }),
      page.getByRole('button', { name: deCommon.dataTable.exportCsv }),
      page.getByRole('button', { name: deCommon.dataTable.columns, exact: true }),
    ]
    for (const entry of entries) {
      await page.keyboard.press('Tab')
      await expect(entry).toBeFocused()
    }
    expect(errors).toEqual([])
    await testInfo.attach('order-list-layout-menu-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Escape')
    await expect(menu).toBeFocused()
    await expect(menu).toHaveAttribute('aria-expanded', 'false')
  })
})
