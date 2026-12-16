import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCreditNote, createMockInvoiceCreditContext } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-2715: "Zugehörige Gutschriften" names a draft by its date, never by a piece of its technical id. */
const INVOICE_ID = 'inv-2715'
const DRAFT_ID = 'abcd1234-5678-4ef0-9abc-def012345678'
const FINAL_ID = 'f00dcafe-1111-4222-8333-444455556666'

const invoice = {
  id: INVOICE_ID,
  invoice_number: 'RE-2026-0042',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  customer_id: 'cust-2715',
  customer_credit_amount: '0.00',
  workshop_order_id: null,
  sales_order_id: null,
  customer: { id: 'cust-2715', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: null, phone: null },
  items: [
    { id: 'item-2715', description: 'Oil Filter', quantity: '2', unit_price: '50', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '100', revenue_group_name: 'Parts' },
  ],
}

const LOCALES = {
  de: { label: 'Gutschrift-Entwurf vom 22.09.2026', heading: 'Zugehörige Gutschriften' },
  en: { label: /^Credit note draft of (09\/22\/2026|22\/09\/2026|22 Sep 2026|Sep 22, 2026)$/, heading: 'Related credit notes' },
} as const

async function setup(page: Page, lang: 'de' | 'en', width: number, withFinal: boolean) {
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang])
  await mockScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => route.fulfill({ json: invoice }))
  const notes = [
    createMockCreditNote({ id: DRAFT_ID, originalInvoiceId: INVOICE_ID, status: 'DRAFT', creditNumber: null, date: '2026-09-22', reason: 'Goodwill' }),
    ...(withFinal
      ? [createMockCreditNote({ id: FINAL_ID, originalInvoiceId: INVOICE_ID, status: 'FINALIZED', creditNumber: 'CN-2026-0004', date: '2026-09-23', reason: 'Defect' })]
      : []),
  ]
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
    route.fulfill({ json: createMockInvoiceCreditContext({ creditNotes: notes }) }),
  )
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
}

for (const lang of ['de', 'en'] as const) {
  for (const width of [1280, 375]) {
    test(`WHEN an invoice has a credit note draft (${lang}, ${width}px) THEN the card says "credit note draft of <date>" and shows no part of the id; a finalized note shows its number`, async ({ page }, testInfo) => {
      const l = LOCALES[lang]
      await setup(page, lang, width, true)
      const card = page.locator('div').filter({ has: page.getByText(l.heading, { exact: true }) }).last()
      await expect(page.getByText(l.heading, { exact: true })).toBeVisible()
      const draftLink = page.getByRole('link', { name: l.label })
      await expect(draftLink).toBeVisible()
      await expect(draftLink).toHaveAttribute('href', `/finance/credit-notes/${DRAFT_ID}`)
      await expect(page.getByRole('link', { name: 'CN-2026-0004' })).toBeVisible()
      // Anti-criterion: no id fragment anywhere in the card.
      await expect(card).not.toContainText(DRAFT_ID.slice(0, 8))
      await expect(card).not.toContainText(FINAL_ID.slice(0, 8))
      await expect(page.getByText(DRAFT_ID.slice(0, 8))).toHaveCount(0)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`related-credit-notes-draft-date-${lang}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
}
