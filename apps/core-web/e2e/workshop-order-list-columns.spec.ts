import { expect, test, type Page } from './fixtures/test'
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

/** Console errors, page errors, failed requests and 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

/** API paths requested while the list loads, to prove there is no per-row request. */
function recordApiPaths(page: Page) {
  const paths: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/')) paths.push(pathname)
  })
  return paths
}

async function setup(page: Page, rows: unknown[] = orders()) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [{ id: MECHANIC_ID, name: 'Alex Novak' }], bays: [] } }),
  )
  const requests = await mockCursorList(page, {
    path: '/api/workshop/orders',
    rows: rows as Array<{ mechanic_id: string | null }>,
    filterRows: (all, params) =>
      params.get('mechanicIds') === 'none' ? all.filter((row) => row.mechanic_id === null) : all,
  })
  await new AutoCorePage(page, 'Order').navigate('/workshop/orders')
  return requests
}

test.describe('AUT-2033: workshop order list columns', () => {
  test('WHEN the list loads THEN plate, appointment, mechanic and total show and the past appointment is marked overdue', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const apiPaths = recordApiPaths(page)
    await setup(page)
    const overdueRow = page.locator('[data-table-row="true"]').filter({ hasText: 'WO-COL-1' }).first()
    await expect(overdueRow).toContainText('W-111AA')
    await expect(overdueRow).toContainText('Alex Novak')
    await expect(overdueRow).toContainText(LIST.overdue)
    const upcomingRow = page.locator('[data-table-row="true"]').filter({ hasText: 'WO-COL-2' }).first()
    await expect(upcomingRow).toContainText('W-222BB')
    await expect(upcomingRow).not.toContainText(LIST.overdue)
    await expect(overdueRow.locator('[data-column-id="status"]')).toBeInViewport()
    // No N+1: one resources request, no order-detail or per-mechanic request for the two rows.
    expect(apiPaths.filter((path) => path === '/api/workshop/resources')).toHaveLength(1)
    expect(apiPaths.filter((path) => /^\/api\/workshop\/orders\/order-(overdue|upcoming)$/.test(path) || /^\/api\/(employees|mechanics)\/[^/]+$/.test(path))).toEqual([])
    expect(problems).toEqual([])
    await testInfo.attach('order-list-columns-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the Spalten menu opens THEN plate, appointment, mechanic and total are selectable', async ({ page }, testInfo) => {
    await setup(page)
    await page.getByRole('button', { name: /Spalten/ }).first().click()
    for (const label of ['plate', 'scheduled', 'mechanic', 'total'] as const) {
      await expect(page.getByRole('menuitemcheckbox', { name: LIST.columns[label] })).toBeVisible()
    }
    // Summe is off by default (keeps Status in view at 1280px); ticking it shows the net total.
    await page.getByRole('menuitemcheckbox', { name: LIST.columns.total }).click()
    await page.keyboard.press('Escape')
    const totalCell = page.locator('[data-table-row="true"]').filter({ hasText: 'WO-COL-1' }).first().locator('[data-column-id="total"]')
    await totalCell.scrollIntoViewIfNeeded()
    await expect(totalCell).toContainText(/39,80/)
    await expect(totalCell).toBeInViewport()
    await testInfo.attach('order-list-columns-menu-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the list is empty THEN the empty state shows', async ({ page }, testInfo) => {
    await setup(page, [])
    await expect(page.getByText(LIST.emptyFiltered)).toBeVisible()
    await testInfo.attach('order-list-columns-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN Kennzeichen, Termin, Mechaniker are sorted and "Ohne Mechaniker" is picked THEN API and address follow', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const requests = await setup(page)
    const sentParam = (name: string) => () => requests.list.at(-1)?.searchParams.get(name)
    for (const [label, sortField] of [['plate', 'plate'], ['scheduled', 'scheduledStartAt'], ['mechanic', 'mechanicId']] as const) {
      await page.getByRole('columnheader').getByRole('button', { name: LIST.columns[label], exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`sortField=${sortField}&sortDirection=asc`))
      await expect.poll(sentParam('sortField')).toBe(sortField)
    }

    await page.getByTestId('data-table-toolbar').getByRole('button', { name: LIST.columns.mechanic, exact: true }).click()
    await page.getByRole('option', { name: LIST.noMechanic }).click()
    await page.keyboard.press('Escape')

    await expect(page).toHaveURL(/filter_mechanicId=none/)
    await expect.poll(sentParam('mechanicIds')).toBe('none')
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(1)
    await expect(page.locator('[data-table-row="true"]').first()).toContainText('WO-COL-2')
    await expect(page.getByTestId('workshop-order-filter-mark-mechanicId')).toContainText(LIST.noMechanic)
    expect(problems).toEqual([])
    await testInfo.attach('order-list-sort-mechanic-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } })
    test('WHEN the phone card renders THEN it shows the plate without overflow', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await setup(page)
      const card = page.locator('li[data-table-row="true"]').filter({ hasText: 'WO-COL-1' }).first()
      await expect(card).toContainText('W-111AA')
      await expect(card).toContainText(LIST.overdue)
      expect(await pageOverflow(page)).toBe(0)
      // An order without a mechanic shows no empty "–" line.
      await expect(page.locator('li[data-table-row="true"]').filter({ hasText: 'WO-COL-2' }).first()).not.toContainText('–')
      expect(problems).toEqual([])
      await testInfo.attach('order-list-columns-phone-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
})
