import { expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../../src/lib/i18n/constants'
import { AutoCorePage } from '../pom/AutoCorePage'
import { RecordPagePOM } from '../pom/RecordPagePOM'
import deSales from '../../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../../locales/en/sales.json' with { type: 'json' }
import { createMockInvoiceDraft, createMockListResponse } from './mock-factories'
import { mockScopeContextHandshake } from './scope-context-handshake'
import { trackRequests } from './settled-requests'
import { trackErrors } from './track-errors'

async function mockGetJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

type Copy = typeof deSales | typeof enSales

/** Heading matcher for the draft editor: the number alone is the title. Pass `draftNumber` to require that exact number. */
export function draftTitlePattern(draftNumber?: string) {
  const number = draftNumber ? draftNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : 'RE-D-\\d+'
  return new RegExp(`^${number}$`)
}

/** Opens customer and dates behind "Ändern"; on a phone the button stands behind "Mehr". */
export async function openDraftFields(page: Page, copy: Copy) {
  const recordPage = new RecordPagePOM(page)
  if (page.viewportSize()!.width < 640) await recordPage.showAllFacts()
  await recordPage.facts.getByRole('button', { name: copy.invoices.draft.changeAria }).click()
  const fields = page.getByTestId('invoice-draft-fields')
  await expect(fields).toBeVisible()
  return fields
}

/** Opens "⋯" of a line (VAT rate, remove) and returns the menu; `position` counts from 1. */
export async function openLineMenu(page: Page, copy: Copy, position: number) {
  const label = copy.orders.create.lineLabel.replace('{{index}}', String(position))
  await page.getByRole('button', { name: copy.orders.detail.lineMenu.replace('{{label}}', label) }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

/** Call it before `goto`. The returned function moves the page past the autosave delay and waits for the requests this started. */
export async function trackAutosave(page: Page) {
  await page.clock.install()
  const requestsSettled = trackRequests(page)
  return async function autosaveDelayPassed() {
    await page.clock.runFor(2_000)
    await requestsSettled()
  }
}

/** Opens the invoice draft editor for `draft` with the shell calls mocked; returns the locale copy and the flow's collected errors. */
export async function openInvoiceDraft(
  page: Page,
  locale: 'de' | 'en',
  draft: ReturnType<typeof createMockInvoiceDraft> = createMockInvoiceDraft(),
  inventory: unknown = createMockListResponse([]),
  orderNumber?: string,
) {
  const problems = trackErrors(page)
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, locale])
  await mockScopeContextHandshake(page)
  await mockGetJson(page, '/api/me/sites', [])
  await mockGetJson(page, '/api/saved-views', { data: [] })
  await mockGetJson(page, '/api/inventory', inventory)
  await mockGetJson(page, `/api/sales/invoices/${draft.id}`, draft)
  await mockGetJson(page, `/api/sales-orders/${draft.sales_order_id}`, { id: draft.sales_order_id, order_number: orderNumber, status: 'CONFIRMED', items: [] })
  await page.goto(`/sales/invoices/${draft.id}/edit`)
  const copy = locale === 'de' ? deSales : enSales
  await expect(page.getByRole('heading', { name: draftTitlePattern(draft.draft_number) })).toBeVisible()
  return { copy, problems }
}
