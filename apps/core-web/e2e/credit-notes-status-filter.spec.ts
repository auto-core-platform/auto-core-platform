import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCreditNote } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1342: status chips on the credit note list; the status lives in the URL, list and draft count share it. */
const ROWS = [
  createMockCreditNote({ id: 'cn-d1', status: 'DRAFT', creditNumber: null, reason: 'Entwurf eins' }),
  createMockCreditNote({ id: 'cn-d2', status: 'DRAFT', creditNumber: null, reason: 'Entwurf zwei' }),
  createMockCreditNote({ id: 'cn-f1', status: 'FINALIZED', creditNumber: 'GS-2026-0001', reason: 'Abgeschlossen eins' }),
  createMockCreditNote({ id: 'cn-v1', status: 'VOID', creditNumber: null, reason: 'Ungueltig eins' }),
]

const byStatus = (rows: typeof ROWS, params: URLSearchParams) => {
  const status = params.get('status')
  return status ? rows.filter((row) => row.status === status) : rows
}

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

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

test('AUT-1342 status=DRAFT in the URL shows only drafts and the draft count (1280px and 375px)', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
  const problems = watchForErrors(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  const requests = await mockCursorList(page, { path: '/api/credit-notes', rows: ROWS, filterRows: byStatus })

  for (const width of [1280, 375]) {
    await test.step(`AUT-1342 only drafts and the draft count (2) at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes?filter_status=DRAFT')

      await expect(rowLocator(page, width)).toHaveCount(2)
      await expect(page.getByTestId('status-quick-filter-DRAFT')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('status-quick-filter-DRAFT')).toContainText('(2)')
      expect(requests.list.every((url) => url.searchParams.get('status') === 'DRAFT')).toBe(true)
      expect(requests.count.every((url) => url.searchParams.get('status') === 'DRAFT')).toBe(true)
      await expectNoPageScroll(page)
      const chip = await page.getByTestId('status-quick-filter-DRAFT').boundingBox()
      if (width < 768) expect(chip?.height ?? 0).toBeGreaterThanOrEqual(44)
      expect(problems).toEqual([])
      await testInfo.attach(`credit-notes-status-draft-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})

test('AUT-1342 a chip click sets the URL status, a second click clears it', async ({ page }, testInfo) => {
  await mockCursorList(page, { path: '/api/credit-notes', rows: ROWS, filterRows: byStatus })
  await page.setViewportSize({ width: 1280, height: 800 })
  await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes')
  await expect(rowLocator(page, 1280)).toHaveCount(4)

  await page.getByTestId('status-quick-filter-VOID').click()
  await expect(page).toHaveURL(/filter_status=VOID/)
  await expect(rowLocator(page, 1280)).toHaveCount(1)
  await testInfo.attach('credit-notes-status-void-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByTestId('status-quick-filter-VOID').click()
  await expect(page).not.toHaveURL(/filter_status/)
  await expect(rowLocator(page, 1280)).toHaveCount(4)
})

test('AUT-1342 a status without documents shows the empty state', async ({ page }, testInfo) => {
  await mockCursorList(page, {
    path: '/api/credit-notes',
    rows: ROWS.filter((row) => row.status !== 'VOID'),
    filterRows: byStatus,
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes?filter_status=VOID')

  await expect(rowLocator(page, 375)).toHaveCount(0)
  await expect(page.getByTestId('status-quick-filter-VOID')).toHaveAttribute('aria-pressed', 'true')
  await testInfo.attach('credit-notes-status-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1342 a failing draft count hides the number and keeps the list usable', async ({ page }, testInfo) => {
  await mockCursorList(page, { path: '/api/credit-notes', rows: ROWS, filterRows: byStatus, failCount: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes')

  await expect(rowLocator(page, 1280)).toHaveCount(4)
  await expect(page.getByTestId('status-quick-filter-DRAFT')).toHaveText(/^Entwurf$/)
  await testInfo.attach('credit-notes-status-count-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
