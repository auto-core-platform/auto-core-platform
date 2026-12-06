import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCreditNote } from './utils/mock-factories'
import { DE_FINANCE } from './helpers/de-finance'

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? 'unknown'
    // ERR_ABORTED is the client cancelling a superseded fetch, not a network error.
    if (reason !== 'net::ERR_ABORTED') problems.push(`requestfailed: ${request.url()} ${reason}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

// Must outlast DATA_TABLE_URL_SYNC_DEBOUNCE_MS (500 ms) so a late URL write would show.
const PAST_URL_SYNC_DEBOUNCE_MS = 1500

/** AUT-1340: a click right after a list renders must not be undone by the deferred sort write to the URL. */
test.describe('List navigation right after load (AUT-1340)', () => {
  test('clicking a link 0 ms after the rows appear stays on the target', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
    }
    await mockCursorList(page, {
      path: '/api/credit-notes',
      rows: [createMockCreditNote({ id: 'cn-race-1', creditNumber: 'GS-RACE-1' })],
    })
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes')

    await page.locator('tr[data-table-row="true"]').first().waitFor()
    await page.getByRole('link', { name: DE_FINANCE.creditNotes.list.openSalesInvoices }).click()
    await page.waitForTimeout(PAST_URL_SYNC_DEBOUNCE_MS)

    await expect(page).toHaveURL(/\/sales\/invoices(\?|$)/)
    expect(problems).toEqual([])
    await testInfo.attach('list-click-after-load-stays-on-target-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
