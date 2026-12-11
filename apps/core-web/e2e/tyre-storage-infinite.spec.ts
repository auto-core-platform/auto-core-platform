import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/** AUT-962: the tyre storage list scrolls in ADR-0035 infinite blocks and keeps offset pages on a column sort. */
const ROW_COUNT = 60
const TITLE = 'Reifenlager'
const PATH = '/workshop/tyre-storage'

const tyreSetRows = () =>
  Array.from({ length: ROW_COUNT }, (_, index) => ({
    id: `tyre-set-inf-${index + 1}`,
    customerId: 'cust-1',
    vehicleId: `veh-${index + 1}`,
    siteId: 'site-1',
    locationId: 'loc-1',
    locationCode: 'RACK-A',
    label: `Winter ${String(1000 + index)}`,
    season: 'WINTER',
    tyreCount: 4,
    rimType: 'ALLOY',
    brand: null,
    model: null,
    dimension: '225/45 R18',
    dotCodes: [],
    treadDepthMm: null,
    conditionNotes: null,
    status: 'IN_STORAGE',
    storedSince: '2026-01-01',
    plannedSwapOn: '2026-03-01',
    binLabel: `B-${index + 1}`,
    customerName: 'Demo Kunde',
    vehiclePlate: `W-${1000 + index}`,
    customerPhone: null,
    customerEmail: null,
  }))

async function mockSupportRoutes(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
}

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Reifenlager infinite list (AUT-962)', () => {
  test('infinite next block', async ({ page }, testInfo) => {
    await mockSupportRoutes(page)
    const requests = await mockCursorList(page, { path: '/api/tyre-sets', rows: tyreSetRows() })

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 375, height: 812 },
    ]) {
      const startedAt = requests.list.length
      await page.setViewportSize(viewport)
      await new AutoCorePage(page, TITLE).navigate(PATH)

      await expect(rowLocator(page, viewport.width).first()).toBeVisible()
      await expect(page.getByTestId('data-table-count')).toHaveText(`${ROW_COUNT} Treffer`)

      const thisVisit = () => requests.list.slice(startedAt)
      const firstBlock = thisVisit().find((url) => !url.searchParams.has('cursor'))
      expect(Object.fromEntries(firstBlock?.searchParams ?? [])).toMatchObject({ pagination: 'cursor', limit: '50' })
      expect(firstBlock?.searchParams.has('page')).toBe(false)
      await expect(page.getByRole('combobox', { name: deCommon.dataTable.rowsPerPageAria })).toHaveCount(0)

      await expect(async () => {
        await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight)
          const scroller = document.querySelector('table')?.parentElement
          if (scroller) scroller.scrollTop = scroller.scrollHeight
        })
        expect(thisVisit().some((url) => url.searchParams.get('cursor') === 'offset:50')).toBe(true)
      }).toPass()
      await expect(page.getByTestId('data-table-announcement')).toHaveText(
        deCommon.dataTable.infinite.endReached_other.replace('{{count}}', String(ROW_COUNT)),
      )
      await expect(page.getByRole('button', { name: deCommon.dataTable.infinite.loadMore })).toHaveCount(0)
      await expectNoPageScroll(page)
      await attach(testInfo, `tyre-storage-infinite-next-block-de-${viewport.width}`, page)
    }
  })

  test('a column sort keeps offset pages', async ({ page }, testInfo) => {
    await mockSupportRoutes(page)
    const requests = await mockCursorList(page, { path: '/api/tyre-sets', rows: tyreSetRows() })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, TITLE).navigate(`${PATH}?sortField=season&sortDirection=asc`)

    await expect(rowLocator(page, 1280).first()).toBeVisible()
    expect(requests.list.length).toBeGreaterThan(0)
    for (const url of requests.list) {
      expect(url.searchParams.has('pagination')).toBe(false)
      expect(url.searchParams.get('page')).toBe('1')
    }
    expect(requests.count).toHaveLength(0)
    await expect(page.getByRole('combobox', { name: deCommon.dataTable.rowsPerPageAria })).toBeVisible()
    await attach(testInfo, 'tyre-storage-offset-sort-unchanged-de-1280', page)
  })

  // AUT-2092
  test('a column header click sends the sort to the API', async ({ page }, testInfo) => {
    await mockSupportRoutes(page)
    const requests = await mockCursorList(page, { path: '/api/tyre-sets', rows: tyreSetRows() })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, TITLE).navigate(`${PATH}?sortField=plannedSwapOn&sortDirection=asc`)

    await expect(rowLocator(page, 1280).first()).toBeVisible()
    expect(requests.list.some((url) => url.searchParams.get('sortField') === 'plannedSwapOn')).toBe(true)
    expect(requests.list.at(-1)?.searchParams.get('sortDirection')).toBe('asc')

    await page.getByRole('columnheader', { name: /Nummer/ }).getByRole('button', { name: 'Nummer', exact: true }).click()
    await expect(async () => {
      const last = requests.list.at(-1)
      expect(last?.searchParams.get('sortField')).toBe('number')
      expect(last?.searchParams.get('sortDirection')).toBe('asc')
    }).toPass()
    // Label has no sort arrow: not sortable.
    await expect(page.getByRole('columnheader', { name: /Bezeichnung/ }).getByRole('button', { name: 'Bezeichnung', exact: true })).toHaveCount(0)
    await attach(testInfo, 'tyre-storage-column-sort-number-de-1280', page)
  })
})
