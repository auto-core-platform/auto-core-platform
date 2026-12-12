import { expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../../src/lib/i18n/constants'
import { AutoCorePage } from '../pom/AutoCorePage'
import deSales from '../../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../../locales/en/sales.json' with { type: 'json' }
import { createMockInvoiceDraft } from './mock-factories'
import { mockScopeContextHandshake } from './scope-context-handshake'
import { trackErrors } from './track-errors'

async function mockGetJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

/** Opens the invoice draft editor for `draft` with the shell calls mocked; returns the locale copy and the flow's collected errors. */
export async function openInvoiceDraft(
  page: Page,
  locale: 'de' | 'en',
  draft: ReturnType<typeof createMockInvoiceDraft> = createMockInvoiceDraft(),
) {
  const problems = trackErrors(page)
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, locale])
  await mockScopeContextHandshake(page)
  await mockGetJson(page, '/api/me/sites', [])
  await mockGetJson(page, '/api/saved-views', { data: [] })
  await mockGetJson(page, '/api/inventory', { data: [], total: 0 })
  await mockGetJson(page, `/api/sales/invoices/${draft.id}`, draft)
  await mockGetJson(page, `/api/sales-orders/${draft.sales_order_id}`, { id: draft.sales_order_id, status: 'CONFIRMED', items: [] })
  await page.goto(`/sales/invoices/${draft.id}/edit`)
  const copy = locale === 'de' ? deSales : enSales
  await expect(page.getByRole('heading', { name: new RegExp(copy.invoices.draft.title.replace('{{number}}', '.+')) })).toBeVisible()
  return { copy, problems }
}
