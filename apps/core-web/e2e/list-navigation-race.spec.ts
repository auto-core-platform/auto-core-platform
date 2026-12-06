import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCreditNote } from './utils/mock-factories'
import { DE_FINANCE } from './helpers/de-finance'

/** AUT-1340: a click right after a list renders must not be undone by the deferred sort write to the URL. */
test.describe('List navigation right after load (AUT-1340)', () => {
  test('clicking a link 0 ms after the rows appear stays on the target', async ({ page }, testInfo) => {
    await mockCursorList(page, {
      path: '/api/credit-notes',
      rows: [createMockCreditNote({ id: 'cn-race-1', creditNumber: 'GS-RACE-1' })],
    })
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [] })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes')

    await page.locator('tr[data-table-row="true"]').first().waitFor()
    await page.getByRole('link', { name: DE_FINANCE.creditNotes.list.openSalesInvoices }).click()
    await page.waitForTimeout(1500)

    await expect(page).toHaveURL(/\/sales\/invoices(\?|$)/)
    await testInfo.attach('list-click-after-load-stays-on-target-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
