import { expect, test, type Page, type Route } from './fixtures/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

/** AUT-3332: an invoice is issued, sent by e-mail from its detail page and sent again; the history shows both. */
const INVOICE_ID = 'inv-send-3332'
const t = deSales.invoices.delivery

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  sales_order_id: 'so-3332',
  customer_id: 'cust-3332',
  customer: { id: 'cust-3332', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com', block_level: 'NONE' },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  supply_date_from: null,
  supply_date_to: null,
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  items: [{ id: 'line-1', description: 'Part', quantity: '1', unit_price: '100', tax_rate: '20', line_total: '120' }],
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockGet(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.request().method() === 'GET' ? json(route, body) : route.fallback(),
  )
}

async function mockInvoice(page: Page, keys: string[]) {
  let issued = false
  const deliveries: Array<Record<string, unknown>> = []
  await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, 'de'])
  await mockScopeContextHandshake(page)
  await mockGet(page, '/api/me/sites', [])
  await mockGet(page, '/api/saved-views', { data: [] })
  await mockGet(page, '/api/inventory', { data: [], total: 0 })
  await mockGet(page, '/api/sales-orders/so-3332', { id: 'so-3332', order_number: 'SO-2026-0001', status: 'CONFIRMED', items: [] })
  await mockGet(page, `/api/invoices/${INVOICE_ID}/settlement`, {
    invoiceId: INVOICE_ID, invoiceStatus: 'FINALIZED', rksvMode: 'REQUIRED_EXTERNAL_KASSE', outstanding: '120.00', payment: null,
  })
  await mockGet(page, `/api/invoices/${INVOICE_ID}/credit-notes`, {
    originalInvoiceId: INVOICE_ID, coverageStatus: 'NONE', creditedGross: '0.00', remainingGross: '120.00', creditNotes: [],
  })
  const current = () => (issued ? { ...draft, status: 'FINALIZED', invoice_number: 'RE-2026-0042' } : draft)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => json(route, current()))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}/finalize`), (route) => {
    issued = true
    return json(route, current())
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/deliveries`), (route) => {
    if (route.request().method() === 'POST') {
      keys.push(route.request().headers()['idempotency-key'])
      const entry = {
        id: `d-${keys.length}`, channel: 'EMAIL', state: 'SENT', recipientEmail: 'jane@example.com',
        createdAt: '2026-09-21T10:00:00.000Z', createdByName: 'Sam Berger',
      }
      deliveries.unshift(entry)
      return json(route, entry, 201)
    }
    return json(route, {
      deliveries,
      draft: { recipientEmail: 'jane@example.com', message: 'Guten Tag,\n\nanbei die Rechnung RE-2026-0042.', attachmentName: 'RE-2026-0042.pdf', eInvoice: false },
    })
  })
}

test('WHEN an invoice is issued, sent and sent again at 375px THEN the history lists both sends', async ({ page }, testInfo) => {
  const keys: string[] = []
  await page.setViewportSize({ width: 375, height: 812 })
  await mockInvoice(page, keys)

  await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
  await page.getByRole('button', { name: deSales.invoices.draft.finalize }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: deSales.invoiceEditor.finalizeDialog.confirm }).click()

  const history = page.getByTestId('invoice-delivery-history')
  await expect(history).toContainText(t.history.empty)
  const invoicePage = new RecordPagePOM(page)
  await invoicePage.run('invoice.send')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel(t.dialog.email)).toHaveValue('jane@example.com')
  await testInfo.attach('invoice-send-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await dialog.getByRole('button', { name: t.send, exact: true }).click()
  await expect(history.getByRole('listitem')).toHaveCount(1)

  await invoicePage.run('invoice.send')
  await dialog.getByRole('button', { name: t.send, exact: true }).click()

  await expect(history.getByRole('listitem')).toHaveCount(2)
  await expect(history.getByRole('listitem').first()).toContainText('an jane@example.com von Sam Berger')
  expect(new Set(keys).size).toBe(2)
  await history.scrollIntoViewIfNeeded()
  await testInfo.attach('invoice-send-history-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
