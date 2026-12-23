import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import rolePermissions from '../src/access/role-permissions.generated.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-4344: cash and card payments with German and mixed VAT rates, and what ACP's own register refuses. */
const INVOICE_ID = 'inv-vat-1'

const invoice = {
  id: INVOICE_ID,
  status: 'ISSUED',
  invoice_number: 'RE-2026-0044',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '200.00',
  total_tax: '26.00',
  total_gross: '226.00',
  tax_mode: 'STANDARD',
  workshop_order_id: null,
  customer: {
    id: 'cust-vat-1',
    type: 'PRIVATE',
    first_name: 'Jane',
    last_name: 'Doe',
    company_name: null,
    email: 'jane@example.com',
    phone: null,
  },
  items: [],
}

type Options = {
  width?: number
  language?: 'en'
  rksvMode?: 'REQUIRED_EXTERNAL_KASSE' | 'REQUIRED_ACP_RKSV'
  blocker?: 'ACP_COUNTRY' | 'ACP_VAT_RATE'
  rejectWith?: string
}

async function openInvoice(page: Page, options: Options = {}) {
  let paid = false
  const posted: unknown[] = []
  const json = (path: string, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body()) }),
    )
  const settlement = () => ({
    invoiceId: INVOICE_ID,
    invoiceStatus: paid ? 'PAID' : 'ISSUED',
    rksvMode: options.rksvMode ?? 'REQUIRED_EXTERNAL_KASSE',
    outstanding: paid ? '0.00' : '226.00',
    fiscalisationBlocker: options.blocker ?? null,
    payment: paid
      ? {
          id: 'pay-1',
          idempotencyKey: 'key-1',
          status: 'SETTLED_EXTERNAL',
          method: 'CASH',
          amount: '226.00',
          currency: 'EUR',
          externalReceiptNumber: 'K-19',
          externalReceiptDate: '2026-09-21',
          fiscalReceipts: [],
        }
      : null,
  })

  await page.setViewportSize({ width: options.width ?? 1280, height: 812 })
  await page.addInitScript(
    ([permissions, key, language]) => {
      window.localStorage.setItem('e2e-active-role', 'ADMIN')
      window.localStorage.setItem('e2e-permissions-override', JSON.stringify(permissions))
      if (language) window.localStorage.setItem(key as string, language as string)
    },
    [rolePermissions.ADMIN, UI_LANGUAGE_STORAGE_KEY, options.language ?? null] as const,
  )
  await json('/api/auth/session', () => ({
    userId: 'user-1',
    email: 'user@example.com',
    tenantId: 'tenant-1',
    activeRole: 'ADMIN',
    activeSiteId: 'site-1',
    defaultLocale: 'de',
    preferredLocale: null,
    customFieldsEnabled: false,
    memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ADMIN' }],
  }))
  await mockScopeContextHandshake(page)
  await json('/api/me/sites', () => [])
  await json('/api/saved-views', () => [])
  await json(`/api/sales/invoices/${INVOICE_ID}`, () => ({ ...invoice, status: paid ? 'PAID' : 'ISSUED' }))
  await json(`/api/invoices/${INVOICE_ID}/credit-notes`, () => ({
    originalInvoiceId: INVOICE_ID,
    coverageStatus: 'NONE',
    creditedGross: '0.00',
    remainingGross: '226.00',
    creditNotes: [],
  }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/settlement`), (route) => {
    if (route.request().method() === 'POST') {
      posted.push(route.request().postDataJSON())
      if (options.rejectWith) {
        return route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 422, code: options.rejectWith, message: 'rejected' }),
        })
      }
      paid = true
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(settlement()) })
  })
  await page.goto(`/sales/invoices/${INVOICE_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0044' })).toBeVisible()
  return { posted }
}

const shot = async (page: Page) => ({
  body: await page.screenshot({ fullPage: true }),
  contentType: 'image/png',
})

test.describe('VAT rates at the cash desk (AUT-4344)', () => {
  for (const width of [1280, 375]) {
    test(`WHEN a 19% and 7% invoice is paid in cash with an external register at ${width}px THEN it is recorded`, async ({ page }, testInfo) => {
      const { posted } = await openInvoice(page, { width })
      await page.getByLabel('Externe Belegnr.').fill('K-19')
      await page.getByRole('button', { name: 'Abrechnung erfassen' }).click()

      await expect(page.getByTestId('settlement-payment-details')).toContainText('K-19')
      await expect(page.getByRole('button', { name: 'Abrechnung erfassen' })).toHaveCount(0)
      expect(posted).toEqual([expect.objectContaining({ method: 'CASH', amount: '226.00' })])
      await testInfo.attach(`aut-4344-external-mixed-rates-paid-de-${width}`, await shot(page))
    })
  }

  const blocked = [
    { blocker: 'ACP_COUNTRY', language: undefined, text: 'ACP-Kasse gibt es nur für Österreich.', slug: 'country-blocked-de' },
    { blocker: 'ACP_VAT_RATE', language: undefined, text: 'ACP-Kasse kann nur 20 % USt. buchen.', slug: 'rate-blocked-de' },
    { blocker: 'ACP_COUNTRY', language: 'en', text: 'ACP register is available for Austria only.', slug: 'country-blocked-en' },
    { blocker: 'ACP_VAT_RATE', language: 'en', text: 'ACP register supports 20% VAT only.', slug: 'rate-blocked-en' },
  ] as const

  for (const { blocker, language, text, slug } of blocked) {
    test(`WHEN ACP cannot take the invoice (${blocker}, ${language ?? 'de'}) THEN it says so and asks for no input`, async ({ page }, testInfo) => {
      const { posted } = await openInvoice(page, { width: 375, language, rksvMode: 'REQUIRED_ACP_RKSV', blocker })

      await expect(page.getByText(text)).toBeVisible()
      await expect(page.getByRole('combobox', { name: language ? 'Payment method' : 'Zahlungsart' })).toHaveCount(0)
      await expect(page.getByLabel(language ? 'Amount (EUR)' : 'Betrag (EUR)')).toHaveCount(0)
      expect(posted).toEqual([])
      await page.getByText(text).scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-4344-acp-${slug}-375`, await shot(page))
    })
  }

  const refused = [
    { language: undefined, field: 'Externe Belegnr.', button: 'Abrechnung erfassen', text: 'Dieser USt.-Satz wird für diese Zahlung nicht unterstützt.', slug: 'de' },
    { language: 'en', field: 'External receipt no.', button: 'Record settlement', text: 'This VAT rate is not supported for this payment.', slug: 'en' },
  ] as const

  for (const { language, field, button, text, slug } of refused) {
    test(`WHEN the server refuses a VAT rate (${language ?? 'de'}) THEN a clear message shows`, async ({ page }, testInfo) => {
      await openInvoice(page, { language, rejectWith: 'VAT_CONTAINER_UNSUPPORTED' })
      await page.getByLabel(field).fill('K-1')
      await page.getByRole('button', { name: button }).click()

      await expect(page.getByText(text)).toBeVisible()
      await testInfo.attach(`aut-4344-vat-rate-refused-${slug}-1280`, await shot(page))
    })
  }
})
