import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { createMockInvoiceDraft } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { openInvoiceDraft, trackAutosave } from './utils/invoice-draft'
import { trackErrors } from './utils/track-errors'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-2380: ACCOUNTING (invoice.read only) gets no create button, a read-only draft and no PATCH. */
async function asRole(page: Page, role: 'ACCOUNTING' | 'ADMIN') {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
}

test.describe('Invoices read-only role (AUT-2380)', () => {
  test('WHEN ACCOUNTING opens the invoice list THEN there is no new-invoice button', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await asRole(page, 'ACCOUNTING')
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    }
    await mockCursorList(page, { path: '/api/sales/invoices', rows: [] })
    await page.goto('/sales/invoices')
    await expect(page.getByRole('heading', { name: deSales.invoices.list.title })).toBeVisible()
    await expect(page.getByRole('button', { name: deSales.invoices.list.newInvoice, exact: true })).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('invoice-list-accounting-no-new-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN ACCOUNTING opens a draft THEN lines, customer and dates are plain text with a notice and no PATCH is sent', async ({ page }, testInfo) => {
    const patches: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'PATCH') patches.push(request.url())
    })
    await asRole(page, 'ACCOUNTING')
    const autosaveDelayPassed = await trackAutosave(page)
    const { problems } = await openInvoiceDraft(page, 'de', createMockInvoiceDraft({ id: 'inv-draft-2380' }))
    await expect(page.getByTestId('invoice-draft-read-only')).toHaveText(deSales.invoices.draft.readOnlyNotice)
    const lines = page.getByTestId('document-main')
    await expect(lines.getByRole('row').filter({ hasText: 'Bremsbeläge vorne' })).toContainText('50,50')
    await expect(lines.locator('input, textarea, select')).toHaveCount(0)
    await expect(lines.getByRole('button')).toHaveCount(0)
    const recordPage = new RecordPagePOM(page)
    await expect(recordPage.facts).toContainText('Jane Doe')
    await expect(recordPage.facts.getByRole('button')).toHaveCount(0)
    await recordPage.expectOnlyOffered(['invoice.preview'])
    await autosaveDelayPassed()
    expect(patches).toEqual([])
    expect(problems).toEqual([])
    await testInfo.attach('invoice-draft-accounting-read-only-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN ADMIN opens a draft THEN it stays editable with the issue action', async ({ page }, testInfo) => {
    await asRole(page, 'ADMIN')
    await openInvoiceDraft(page, 'de', createMockInvoiceDraft({ id: 'inv-draft-2380-admin' }))
    await expect(page.getByTestId('invoice-draft-read-only')).toHaveCount(0)
    await expect(page.locator('#line-0-quantity')).toBeEnabled()
    await new RecordPagePOM(page).expectOnlyOffered(['invoice.discardDraft', 'invoice.finalize', 'invoice.preview'])
    await testInfo.attach('invoice-draft-admin-editable-de', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
