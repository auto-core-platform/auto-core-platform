import { test, expect, type Page } from '@playwright/test'
import { DE_COMMON } from './helpers/de-common'
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList, requestedBlocks } from './utils/cursor-list-mock'
import { createMockInventoryCount } from './utils/mock-factories'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

const T = DE_INVENTORY.inventoryCounts
const TOTAL = 260

type Row = ReturnType<typeof createMockInventoryCount>

/** Newest first like the API: IV-2026-0260 is the newest, IV-2026-0001 the oldest (a stocktake of a past year). */
const ROWS: Row[] = Array.from({ length: TOTAL }, (_, index) => {
  const n = TOTAL - index
  return createMockInventoryCount({
    id: `count-${n}`,
    countNumber: `IV-2026-${String(n).padStart(4, '0')}`,
    description: n === 1 ? 'Jahresinventur Vorjahr' : null,
    scope: 'ITEM_LIST',
    status: n % 5 === 0 ? 'COMPLETED' : n === 1 ? 'POSTED' : 'OPEN',
    effectiveDate: n <= 40 ? '2025-06-30' : '2026-06-30',
    lineCount: 4,
    countedLineCount: 2,
  })
})

/** Mirrors the server: search (number, description), status and the Stichtag range. */
function filterRows(rows: Row[], params: URLSearchParams) {
  const search = (params.get('search') ?? '').toLowerCase()
  const status = params.get('status')
  const from = params.get('effectiveFrom')
  const to = params.get('effectiveTo')
  return rows.filter(
    (row) =>
      (!search || `${row.countNumber} ${row.description ?? ''}`.toLowerCase().includes(search)) &&
      (!status || row.status === status) &&
      (!from || row.effectiveDate >= from) &&
      (!to || row.effectiveDate <= to),
  )
}

async function openList(page: Page, rows: Row[] = ROWS, path = '/inventory-counts') {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  // The table loads the detail of the row under the mouse in advance: scrolling can put any row there.
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/inventory-counts\/[^/?]+$/), (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()
    return route.fulfill({ json: { ...rows.find((row) => row.id === id), lines: [] } })
  })
  const requests = await mockCursorList(page, { path: '/api/inventory-counts', rows, filterRows })
  await page.goto(path)
  await expect(page.getByRole('heading', { name: T.list.title, exact: true })).toBeVisible()
  return requests
}

test.describe('Inventory count list: every stocktake reachable, server-side filters (AUT-2135)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('WHEN the site has more than 200 stocktakes THEN further blocks load and the oldest is reachable', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests = await openList(page)
    await expect(page.getByTestId('data-table-count')).toHaveText(`${TOTAL} Treffer`)
    expect(Object.fromEntries(requests.list[0].searchParams)).toEqual({ pagination: 'cursor', limit: '50' })
    await expect(page.getByText('IV-2026-0260')).toBeVisible()
    await expect(page.getByText('IV-2026-0001', { exact: true })).toHaveCount(0)

    const loadMore = page.getByRole('button', { name: DE_COMMON.dataTable.infinite.loadMore })
    for (const block of ['offset:50', 'offset:100', 'offset:150', 'offset:200', 'offset:250']) {
      await loadMore.click()
      await expect.poll(() => requestedBlocks(requests).has(block)).toBe(true)
    }
    await expect(loadMore).toHaveCount(0)
    const oldest = page.getByText('IV-2026-0001', { exact: true })
    // The table is virtualized: scroll every scroller to its end until the oldest row is rendered.
    await expect(async () => {
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
        for (const el of document.querySelectorAll('*')) if (el.scrollHeight > el.clientHeight + 50) el.scrollTop = el.scrollHeight
      })
      await expect(oldest).toBeInViewport()
    }).toPass()
    await testInfo.attach('inventory-counts-list-paged-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the user searches an old stocktake THEN the server filters, with no client-side filtering', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests = await openList(page)
    // Typing before the first block is there would cancel its request.
    await expect(page.getByTestId('data-table-count')).toHaveText(`${TOTAL} Treffer`)
    await expect(page.getByText('IV-2026-0260')).toBeVisible()
    await page.getByPlaceholder(T.list.searchPlaceholder).fill('Jahresinventur')
    await expect(page.getByText('IV-2026-0001', { exact: true })).toBeVisible()
    await expect(page.getByText('IV-2026-0260')).toHaveCount(0)
    await expect(page.getByTestId('data-table-count')).toHaveText('1 Treffer')
    expect(requests.list.at(-1)?.searchParams.get('search')).toBe('Jahresinventur')
    expect(requests.count.at(-1)?.searchParams.get('search')).toBe('Jahresinventur')
    await testInfo.attach('inventory-counts-list-search-old-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN "Zu buchen" is tapped THEN only completed counts show, the URL holds the state and a second tap clears it', async ({ page }, testInfo) => {
    const requests = await openList(page)
    const toPost = page.getByRole('button', { name: T.list.toPost })
    await expect(toPost).toHaveAttribute('aria-pressed', 'false')
    await toPost.click()
    await expect(page).toHaveURL(/filter_status=COMPLETED/)
    await expect(toPost).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('data-table-count')).toHaveText('52 Treffer')
    expect(requests.list.at(-1)?.searchParams.get('status')).toBe('COMPLETED')
    await testInfo.attach('inventory-counts-list-to-post-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.reload()
    await expect(page.getByRole('button', { name: T.list.toPost })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: T.list.toPost }).click()
    await expect(page).not.toHaveURL(/filter_status/)
    await expect(page.getByTestId('data-table-count')).toHaveText(`${TOTAL} Treffer`)
  })

  test('WHEN a Stichtag range is in the URL THEN the server filters by it and the state survives a reload', async ({ page }, testInfo) => {
    const requests = await openList(page, ROWS, '/inventory-counts?filter_effectiveDate=2025-01-01,2025-12-31')
    await expect(page.getByTestId('data-table-count')).toHaveText('40 Treffer')
    const params = requests.list.at(-1)?.searchParams
    expect(params?.get('effectiveFrom')).toBe('2025-01-01')
    expect(params?.get('effectiveTo')).toBe('2025-12-31')
    await expect(page.getByText('IV-2026-0040', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: new RegExp(T.list.dateFilter) })).toContainText('2025')
    await testInfo.attach('inventory-counts-list-stichtag-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.reload()
    await expect(page.getByTestId('data-table-count')).toHaveText('40 Treffer')
  })

  test('WHEN no stocktake matches THEN the empty state shows, and a failing list shows an error with retry', async ({ page }, testInfo) => {
    const requests = await openList(page, [])
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(0)
    await expect(page.getByText(DE_COMMON.dataTable.noResults)).toBeVisible()
    await testInfo.attach('inventory-counts-list-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    requests.failList = true
    await page.getByRole('button', { name: T.list.toPost }).click()
    await expect(page.getByText(DE_COMMON.dataTable.loading.loadFailed)).toBeVisible()
    await expect(page.getByRole('button', { name: DE_COMMON.dataTable.loading.retry })).toBeVisible()
    await testInfo.attach('inventory-counts-list-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Inventory count list at 375 px (AUT-2135)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the list opens on a phone THEN the filters have no overflow and 44 px targets', async ({ page }, testInfo) => {
    await openList(page)
    await expect(page.getByText('IV-2026-0260').first()).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(await controlsShorterThan44(page.getByRole('group', { name: T.list.statusFilterLabel }))).toEqual([])
    await testInfo.attach('inventory-counts-list-filters-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
