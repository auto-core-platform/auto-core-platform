import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { openListMenu } from './utils/list-menu'

/** AUT-4023: "CSV exportieren" of the sorted order list holds every match, not only the shown page. */

const EXPORT = deCommon.dataTable.exportCsv
const CUSTOMER = deWorkshop.orders.list.columns.customer
const CAP_NOTICE = deCommon.dataTable.exportCsvCapped.replace('{{max}}', '2.000')

const surname = (index: number) => `Kunde-${String(index).padStart(4, '0')}`

/** Orders in reverse surname order, so only a real sort puts the first surname on top. */
function orders(total: number) {
  return Array.from({ length: total }, (_, index) => {
    const number = total - index
    return createMockWorkshopOrder({
      id: `order-${number}`,
      order_number: `WO-CSV-${number}`,
      customer: createMockCustomer({ first_name: 'Test', last_name: surname(number) }),
    })
  })
}

async function setup(page: Page, total: number) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [], bays: [] } }),
  )
  const requests = await mockCursorList(page, {
    path: '/api/workshop/orders',
    rows: orders(total),
    filterRows: (rows, params) =>
      params.get('sortField') === 'customer'
        ? [...rows].sort((a, b) => a.customer.last_name.localeCompare(b.customer.last_name))
        : rows,
  })
  await new AutoCorePage(page, 'Order').navigate('/workshop/orders')
  return requests
}

async function sortByCustomer(page: Page) {
  await page.getByRole('button', { name: CUSTOMER, exact: true }).click()
  await expect(page.locator('[data-table-row="true"]').first()).toContainText(surname(1))
}

async function exportLines(page: Page) {
  await openListMenu(page)
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: EXPORT }).click()])
  const chunks: Buffer[] = []
  for await (const chunk of await download.createReadStream()) chunks.push(Buffer.from(chunk))
  const lines = Buffer.concat(chunks).toString('utf8').split('\r\n').filter((line) => line.length > 0)
  return { fileName: download.suggestedFilename(), lines }
}

/** The toast slides and fades in; wait until it is fully there, so the screenshot can be read. */
async function expectSettledToast(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
  await expect(toast).toHaveCSS('opacity', '1')
  await expect(toast).toBeInViewport({ ratio: 1 })
}

function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

test.describe('AUT-4023: CSV export of the sorted workshop order list', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('WHEN the list is sorted by customer THEN the CSV holds every order in that order under a dated file name', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await setup(page, 231)
    await sortByCustomer(page)

    const { fileName, lines } = await exportLines(page)

    expect(lines).toHaveLength(232)
    expect(lines[1]).toContain(surname(1))
    expect(lines[231]).toContain(surname(231))
    expect(fileName).toMatch(/^werkstattauftraege-\d{4}-\d{2}-\d{2}\.csv$/)
    expect(problems).toEqual([])
    await testInfo.attach('order-list-csv-sorted-all-rows-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN more than 2.000 orders match the sorted list THEN the file ends at the cap and a message says so', async ({ page }, testInfo) => {
    await setup(page, 2040)
    await sortByCustomer(page)

    const { lines } = await exportLines(page)

    // Header, 2.000 orders, notice line.
    expect(lines).toHaveLength(2002)
    expect(lines[2001]).toContain(CAP_NOTICE)
    await expectSettledToast(page, CAP_NOTICE)
    await testInfo.attach('order-list-csv-sorted-capped-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a page fails during the export THEN an error shows and no file is downloaded', async ({ page }, testInfo) => {
    const requests = await setup(page, 231)
    await sortByCustomer(page)
    let downloads = 0
    page.on('download', () => (downloads += 1))
    requests.failList = true
    await openListMenu(page)

    await page.getByRole('button', { name: EXPORT }).click()

    await expectSettledToast(page, deCommon.dataTable.exportCsvFailed)
    expect(downloads).toBe(0)
    await testInfo.attach('order-list-csv-sorted-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the sorted list is empty THEN the export is not offered', async ({ page }, testInfo) => {
    await setup(page, 0)
    await new AutoCorePage(page, 'Order').navigate('/workshop/orders?sortField=customer&sortDirection=asc')

    await expect(page.getByText(deWorkshop.orders.list.emptyFiltered)).toBeVisible()
    await openListMenu(page)
    await expect(page.getByRole('button', { name: EXPORT })).toBeDisabled()
    await testInfo.attach('order-list-csv-sorted-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
