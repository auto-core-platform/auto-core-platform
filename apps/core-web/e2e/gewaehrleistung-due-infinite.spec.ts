import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-963: the warranty-due list scrolls in ADR-0035 infinite blocks and keeps the unpaged list for search and other sorts. */
const ROW_COUNT = 60
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'

const dueRows = () =>
  Array.from({ length: ROW_COUNT }, (_, index) => ({
    id: `gwl-inf-${index + 1}`,
    sale_number: `V-${1000 + index}`,
    vehicle_id: `veh-${index + 1}`,
    customer_id: `cust-${index + 1}`,
    vehicle: { id: `veh-${index + 1}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: `W-${1000 + index}`, vin: null },
    customer: { id: `cust-${index + 1}`, first_name: 'Maria', last_name: `Gruber ${index + 1}`, company_name: null },
    handed_over_at: '2026-01-10T00:00:00.000Z',
    gewaehrleistung_ends_on: '2027-01-10T00:00:00.000Z',
    presumption_ends_on: '2026-07-10T00:00:00.000Z',
    gewaehrleistung_rule_version: null,
  }))

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

/** Collects console errors, page errors and failed API responses of the flow. */
function collectFlowErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  return errors
}

/** Answers the shell requests next to the list calls, so error collection sees only the flow. */
async function mockShell(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
}

/** The unpaged list: every non-cursor request gets all rows in one answer (the cursor mock handles the rest). */
async function mockUnpagedFallback(page: Page, rows: unknown[]) {
  const unpaged: URL[] = []
  await page.route(AutoCorePage.apiRouteMatcher(API), async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('pagination') === 'cursor') {
      await route.fallback()
      return
    }
    unpaged.push(url)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: rows, meta: { total: rows.length, page: 1, pageSize: rows.length, pageCount: 1 } }),
    })
  })
  return unpaged
}

test.describe('Gewährleistung fällig infinite list (AUT-963)', () => {
  test('infinite next block', async ({ page }, testInfo) => {
    const requests = await mockCursorList(page, { path: API, rows: dueRows() })

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 375, height: 812 },
    ]) {
      const startedAt = requests.list.length
      await page.setViewportSize(viewport)
      await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

      await expect(rowLocator(page, viewport.width).first()).toBeVisible()
      await expect(page.getByTestId('data-table-count')).toHaveText(`${ROW_COUNT} Treffer`)

      const thisVisit = () => requests.list.slice(startedAt)
      const firstBlock = thisVisit().find((url) => !url.searchParams.has('cursor'))
      expect(Object.fromEntries(firstBlock?.searchParams ?? [])).toMatchObject({
        pagination: 'cursor',
        limit: '50',
        endsWithinDays: '30',
      })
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
      await attach(testInfo, `gewaehrleistung-due-infinite-next-block-de-${viewport.width}`, page)
    }
  })

  test('changing the window restarts the cursor chain', async ({ page }) => {
    const requests = await mockCursorList(page, { path: API, rows: dueRows() })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
    await expect(rowLocator(page, 1280).first()).toBeVisible()

    await page.getByLabel(deVehicles.gewaehrleistungDue.windowAria).selectOption('90')
    await expect(async () => {
      expect(requests.list.some((url) => url.searchParams.get('endsWithinDays') === '90' && !url.searchParams.has('cursor'))).toBe(true)
    }).toPass()
    await expect(async () => {
      expect(requests.count.some((url) => url.searchParams.get('endsWithinDays') === '90')).toBe(true)
    }).toPass()
  })

  test('a search keeps the unpaged list', async ({ page }, testInfo) => {
    const rows = dueRows()
    const requests = await mockCursorList(page, { path: API, rows })
    const unpaged = await mockUnpagedFallback(page, rows)
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(`${PATH}?search=W-1000`)

    await expect(rowLocator(page, 1280).first()).toBeVisible()
    expect(unpaged.length).toBeGreaterThan(0)
    expect(requests.list.every((url) => url.searchParams.get('pagination') !== 'cursor')).toBe(true)
    expect(requests.count).toHaveLength(0)
    await expect(page.getByRole('combobox', { name: deCommon.dataTable.rowsPerPageAria })).toBeVisible()
    await attach(testInfo, 'gewaehrleistung-due-search-unpaged-de-1280', page)
  })

  test('phone cards show vehicle, customer and Basisfrist end at 390px', async ({ page }, testInfo) => {
    await mockShell(page)
    await mockCursorList(page, { path: API, rows: dueRows() })
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

    const card = rowLocator(page, 390).first()
    await expect(card).toContainText('W-1000')
    await expect(card).toContainText('Skoda Octavia · 2020')
    await expect(card).toContainText('Maria Gruber 1')
    await expect(card).toContainText('10.01.2027')
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await attach(testInfo, 'gewaehrleistung-due-card-basisfrist-de-390', page)
  })

  test('shows the empty state at 375px', async ({ page }, testInfo) => {
    await mockCursorList(page, { path: API, rows: [] })
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

    await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer')
    await expect(rowLocator(page, 375)).toHaveCount(0)
    await expectNoPageScroll(page)
    await attach(testInfo, 'gewaehrleistung-due-empty-de-375', page)
  })

  test('shows the load error with a retry at 375px', async ({ page }, testInfo) => {
    const requests = await mockCursorList(page, { path: API, rows: dueRows() })
    requests.failList = true
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

    await expect(page.getByRole('button', { name: deCommon.dataTable.loading.retry })).toBeVisible()
    await expectNoPageScroll(page)
    await attach(testInfo, 'gewaehrleistung-due-error-de-375', page)
  })

  test('a failed unpaged list shows the error and retry, never the empty state', async ({ page }, testInfo) => {
    let fail = true
    // Browser "Failed to load resource" lines carry no URL and also come from unrelated, unmocked shell requests, so
    // network errors are checked per response: only the injected 500 on this endpoint may fail.
    const problems: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        problems.push(`console: ${message.text()}`)
      }
    })
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      const url = response.url()
      if (response.status() >= 400 && url.includes(API) && response.status() !== 500) {
        problems.push(`${response.status()}: ${url}`)
      }
    })
    await page.route(AutoCorePage.apiRouteMatcher(API), async (route) => {
      if (fail) {
        await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: dueRows().slice(0, 3), meta: { total: 3, page: 1, pageSize: 3, pageCount: 1 } }),
      })
    })
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(`${PATH}?search=W-1000`)

    await expect(page.getByRole('alert')).toContainText(deCommon.dataTable.loading.loadFailed)
    await expect(page.getByText(deVehicles.gewaehrleistungDue.empty)).toHaveCount(0)
    await attach(testInfo, 'gewaehrleistung-due-unpaged-error-de-375', page)

    fail = false
    await page.getByRole('button', { name: deCommon.dataTable.loading.retry }).click()
    await expect(rowLocator(page, 375).first()).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(problems).toEqual([])
  })
})
