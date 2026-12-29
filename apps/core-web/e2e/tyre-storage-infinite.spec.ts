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

  // AUT-2092: the mock sorts like the server (sortField/sortDirection), so the rendered order proves the param reaches the list.
  test('column sorts reorder the visible rows without console or network errors', async ({ page }, testInfo) => {
    const problems: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console: ${message.text()}`)
    })
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
    })
    page.on('requestfailed', (request) => {
      if (request.url().includes('/api/')) problems.push(`failed ${request.url()}`)
    })

    const dueDates = ['2026-09-01', '2026-03-15', '2026-11-20', '2026-01-10', '2026-06-05']
    const racks = [
      ['RACK-B', 'A2'],
      ['RACK-A', 'B1'],
      ['RACK-B', 'A1'],
      ['RACK-A', 'A3'],
      ['RACK-C', 'A1'],
    ]
    const rows = dueDates.map((plannedSwapOn, index) => ({
      ...tyreSetRows()[index],
      id: `tyre-set-sort-${index + 1}`,
      number: `TS-00000${index + 1}`,
      label: `Winter S${index + 1}`,
      plannedSwapOn,
      locationCode: racks[index][0],
      binLabel: racks[index][1],
    }))
    const key = (row: (typeof rows)[number], field: string) =>
      field === 'binLabel' ? `${row.locationCode} ${row.binLabel}` : String((row as Record<string, unknown>)[field] ?? '')
    await mockSupportRoutes(page)
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      )
    }
    const requests = await mockCursorList(page, {
      path: '/api/tyre-sets',
      rows,
      filterRows: (all, params) => {
        const field = params.get('sortField')
        if (!field) return all
        const direction = params.get('sortDirection') === 'desc' ? -1 : 1
        return [...all].sort((a, b) => key(a, field).localeCompare(key(b, field)) * direction)
      },
    })
    await page.setViewportSize({ width: 1600, height: 900 })
    await new AutoCorePage(page, TITLE).navigate(PATH)
    await expect(rowLocator(page, 1600).first()).toBeVisible()

    const header = (name: string) => page.getByRole('columnheader', { name: new RegExp(name) })
    const sortButton = (name: string) => header(name).getByRole('button', { name, exact: true })
    const labels = async () =>
      (await page.locator('tr[data-table-row="true"]').allTextContents()).map((text) => /Winter S\d/.exec(text)?.[0])

    await sortButton('Wechsel fällig').click()
    await expect(async () => {
      const last = requests.list.at(-1)
      expect(last?.searchParams.get('sortField')).toBe('plannedSwapOn')
      expect(last?.searchParams.get('sortDirection')).toBe('asc')
      expect(await labels()).toEqual(['Winter S4', 'Winter S2', 'Winter S5', 'Winter S1', 'Winter S3'])
    }).toPass()
    await expect(header('Wechsel fällig')).toBeVisible()
    await attach(testInfo, 'tyre-storage-column-sort-due-de-1600', page)

    await sortButton('Regal / Platz').click()
    await expect(async () => {
      expect(requests.list.at(-1)?.searchParams.get('sortField')).toBe('binLabel')
      expect(await labels()).toEqual(['Winter S4', 'Winter S2', 'Winter S3', 'Winter S1', 'Winter S5'])
    }).toPass()
    await attach(testInfo, 'tyre-storage-column-sort-rack-de-1600', page)

    await sortButton('Nummer').click()
    await expect(async () => {
      expect(requests.list.at(-1)?.searchParams.get('sortField')).toBe('number')
    }).toPass()
    // Label has no sort arrow: not sortable.
    await expect(header('Bezeichnung').getByRole('button', { name: 'Bezeichnung', exact: true })).toHaveCount(0)
    await attach(testInfo, 'tyre-storage-column-sort-number-de-1600', page)
    expect(problems).toEqual([])
  })
})

test.describe('Reifenlager keeps its place (AUT-4026)', () => {
  test('WHEN a set is opened from further down and the user goes back THEN the list is where it was', async ({ page }, testInfo) => {
    await mockSupportRoutes(page)
    await mockCursorList(page, { path: '/api/tyre-sets', rows: tyreSetRows() })
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, TITLE).navigate(PATH)
    const row = page.locator('li[data-row-id="tyre-set-inf-20"]')
    await expect(rowLocator(page, 375).first()).toBeVisible()
    await expect(async () => {
      await page.evaluate(() => {
        if (!document.querySelector('[data-row-id="tyre-set-inf-20"]')) window.scrollBy(0, 300)
      })
      await expect(row).toBeVisible({ timeout: 100 })
    }).toPass({ intervals: [50] })
    await row.scrollIntoViewIfNeeded()
    const placeBefore = (await row.boundingBox())!.y

    await row.click()
    await expect(page).toHaveURL(/\/workshop\/tyre-storage\/tyre-set-inf-20$/)
    await expect(row).toHaveCount(0)
    await page.goBack()

    await expect(row).toHaveAttribute('data-returned', 'true')
    await expect(async () => {
      expect(Math.abs((await row.boundingBox())!.y - placeBefore)).toBeLessThanOrEqual(4)
    }).toPass()
    await attach(testInfo, 'tyre-storage-back-to-row-de-375', page)
  })
})
