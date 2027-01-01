import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee, createMockWorkshopOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { pageOverflow } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { openListMenu } from './utils/list-menu'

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
    await openListMenu(page)
    await page.getByRole('button', { name: 'Spalten', exact: true }).click()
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

    test('AUT-4906: WHEN two orders are handed over and one is refused THEN the reason shows and only that order stays selected', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const copy = deWorkshop.serviceAdvisor.bulk
      const posts: unknown[] = []
      const employees = [createMockEmployee({ id: 'advisor-eva', name: 'Eva Berger', role: 'SERVICE_ADVISOR' })]
      await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
        route.fulfill({ json: { data: employees, meta: { total: 1, page: 1, limit: 100, totalPages: 1 } } }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/service-advisor/bulk'), (route) => {
        posts.push(route.request().postDataJSON())
        const failed = [{ orderId: 'order-upcoming', orderNumber: 'WO-COL-2', code: 'WORKSHOP_ORDER_FIELD_STALE' }]
        return route.fulfill({ json: { changed: 1, unchanged: 0, failed } })
      })
      const [overdue, upcoming] = orders()
      await setup(page, [{ ...overdue, service_advisor_id: 'advisor-old', service_advisor_name: 'Karl Frueher' }, upcoming])

      const boxOf = (orderNo: string) =>
        page.locator('li[data-table-row="true"]').filter({ hasText: orderNo }).getByRole('checkbox', { name: deCommon.dataTable.selectRow })
      await boxOf('WO-COL-1').click()
      await boxOf('WO-COL-2').click()
      await page.getByRole('toolbar', { name: deCommon.dataTable.actionBar.label }).getByRole('button', { name: copy.action }).click()

      const dialog = page.getByRole('dialog', { name: copy.title })
      await dialog.getByRole('combobox', { name: copy.person }).click()
      await page.getByRole('option', { name: 'Eva Berger' }).click()
      await expect(dialog.getByRole('button', { name: copy.submit })).toBeEnabled()
      await testInfo.attach('order-list-advisor-handover-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: copy.submit }).click()

      await expect(dialog.getByRole('alert')).toContainText('WO-COL-2')
      await expect(dialog).toContainText(copy.success_one.replace('{{count}}', '1'))
      expect(posts).toEqual([
        {
          orders: [
            { id: 'order-overdue', expectedServiceAdvisorId: 'advisor-old' },
            { id: 'order-upcoming', expectedServiceAdvisorId: null },
          ],
          serviceAdvisorId: 'advisor-eva',
        },
      ])
      expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach('order-list-advisor-refused-de-375', { body: await page.screenshot(), contentType: 'image/png' })

      // The cross in the corner has the same name and comes after it.
      await dialog.getByRole('button', { name: copy.close }).first().click()
      await expect(boxOf('WO-COL-2')).toBeChecked()
      await expect(boxOf('WO-COL-1')).not.toBeChecked()
      expect(problems).toEqual([])
    })
  })
})

test.describe('AUT-4026: the long workshop order list keeps its place', () => {
  const ROWS = 200
  const manyOrders = () =>
    Array.from({ length: ROWS }, (_, index) =>
      createMockWorkshopOrder({ id: `order-back-${index + 1}`, order_number: `WO-BACK-${index + 1}`, status: 'SCHEDULED' }),
    )

  test('WHEN row 120 is opened and the user goes back THEN the same row is at the same place and marked', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const problems = watchForErrors(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await setup(page, manyOrders())
    const row = page.locator('tr[data-row-id="order-back-120"]')
    await expect(page.locator('tr[data-table-row="true"]').first()).toBeVisible()
    // Scroll the table as a user does, a few rows at a time, until row 120 is on screen.
    await expect(async () => {
      await page.evaluate(() => {
        const box = document.querySelector('table')?.parentElement
        if (box && !box.querySelector('[data-row-id="order-back-120"]')) box.scrollTop += 300
      })
      await expect(row).toBeVisible({ timeout: 100 })
    }).toPass({ timeout: 60_000, intervals: [50] })
    await row.scrollIntoViewIfNeeded()
    // Read the place once it rests.
    let previous = Number.NaN
    await expect(async () => {
      const before = previous
      previous = (await row.boundingBox())!.y
      expect(previous).toBe(before)
    }).toPass()
    const placeBefore = previous

    await row.getByRole('link').first().click()
    await expect(page).toHaveURL(/\/workshop\/orders\/order-back-120$/)
    // The detail page is on screen, so the list is really gone.
    await expect(row).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /WO-BACK-120/ }).first()).toBeVisible()
    await page.goBack()

    await expect(row).toHaveAttribute('data-returned', 'true')
    await expect(row).toBeInViewport()
    await expect(async () => {
      expect(Math.abs((await row.boundingBox())!.y - placeBefore)).toBeLessThanOrEqual(4)
    }).toPass()
    // Without a backend the detail page's unmocked side panels answer 502; anything else counts.
    expect(problems.filter((problem) => !problem.startsWith('502:') && !problem.includes('502 (Bad Gateway)'))).toEqual([])
    await testInfo.attach('order-list-back-to-row-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
