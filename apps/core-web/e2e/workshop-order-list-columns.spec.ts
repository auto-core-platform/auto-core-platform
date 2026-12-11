import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { pageOverflow } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const LIST = deWorkshop.orders.list

const DAY_MS = 24 * 60 * 60 * 1000
const MECHANIC_ID = 'mech-columns-1'

function orders() {
  const now = Date.now()
  const base = createMockWorkshopOrder({ id: 'order-overdue', order_number: 'WO-COL-1', status: 'SCHEDULED' })
  const overdue = {
    ...base,
    vehicle: { ...base.vehicle, plate: 'W-111AA' },
    scheduled_start_at: new Date(now - 2 * DAY_MS).toISOString(),
    mechanic_id: MECHANIC_ID,
  }
  const upcoming = {
    ...createMockWorkshopOrder({ id: 'order-upcoming', order_number: 'WO-COL-2', status: 'SCHEDULED' }),
    vehicle: { ...base.vehicle, id: 'vehicle-col-2', plate: 'W-222BB' },
    scheduled_start_at: new Date(now + 2 * DAY_MS).toISOString(),
    mechanic_id: null,
  }
  return [overdue, upcoming]
}

async function setup(page: import('@playwright/test').Page, rows: unknown[] = orders()) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [{ id: MECHANIC_ID, name: 'Alex Novak' }], bays: [] } }),
  )
  await mockCursorList(page, { path: '/api/workshop/orders', rows: rows as never[] })
  await new AutoCorePage(page, 'Order').navigate('/workshop/orders')
}

test.describe('AUT-2033: workshop order list columns', () => {
  test('WHEN the list loads THEN plate, appointment, mechanic and total show and the past appointment is marked overdue', async ({ page }, testInfo) => {
    await setup(page)
    const overdueRow = page.locator('[data-table-row="true"]').filter({ hasText: 'WO-COL-1' }).first()
    await expect(overdueRow).toContainText('W-111AA')
    await expect(overdueRow).toContainText('Alex Novak')
    await expect(overdueRow).toContainText(/39,80/)
    await expect(overdueRow).toContainText(LIST.overdue)
    const upcomingRow = page.locator('[data-table-row="true"]').filter({ hasText: 'WO-COL-2' }).first()
    await expect(upcomingRow).toContainText('W-222BB')
    await expect(upcomingRow).not.toContainText(LIST.overdue)
    await testInfo.attach('order-list-columns-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the Spalten menu opens THEN plate, appointment, mechanic and total are selectable', async ({ page }, testInfo) => {
    await setup(page)
    await page.getByRole('button', { name: /Spalten/ }).first().click()
    for (const label of ['plate', 'scheduled', 'mechanic', 'total'] as const) {
      await expect(page.getByRole('menuitemcheckbox', { name: LIST.columns[label] })).toBeVisible()
    }
    await testInfo.attach('order-list-columns-menu-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the list is empty THEN the empty state shows', async ({ page }, testInfo) => {
    await setup(page, [])
    await expect(page.getByText(LIST.empty)).toBeVisible()
    await testInfo.attach('order-list-columns-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } })
    test('WHEN the phone card renders THEN it shows the plate without overflow', async ({ page }, testInfo) => {
      await setup(page)
      const card = page.locator('li[data-table-row="true"]').filter({ hasText: 'WO-COL-1' }).first()
      await expect(card).toContainText('W-111AA')
      await expect(card).toContainText(LIST.overdue)
      expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach('order-list-columns-phone-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
})
