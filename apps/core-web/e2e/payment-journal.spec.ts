import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { AutoCorePage } from './pom/AutoCorePage'
import { e2eActiveScopeContextDigest, ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

const t = deFinance.paymentJournal

function row(id: string, method: string, amount: string, over: Record<string, unknown> = {}) {
  return {
    id,
    kind: 'PAYMENT',
    date: '2026-03-10',
    recordedAt: '2026-03-10T09:00:00.000Z',
    valueDate: '2026-03-10',
    invoiceId: `inv-${id}`,
    invoiceNumber: `RE-${id}`,
    customerName: 'Muster Fahrzeughandel GmbH',
    siteName: 'Wien',
    method,
    amount,
    currency: 'EUR',
    countsAsMoney: true,
    reversed: false,
    reference: 'RE-2026-000123 Restzahlung',
    receiptNumber: null,
    userName: 'Anna Beispiel',
    ...over,
  }
}

const ROWS = [
  row('1001', 'BANK_TRANSFER', '1250.00'),
  row('1002', 'CARD', '89.90', { receiptNumber: 'KASSA-4711', reference: null }),
  row('1003', 'CREDIT_REFUND', '-20.00'),
  row('1004', 'CREDIT_OFFSET', '40.00', { countsAsMoney: false }),
]

async function mockJournal(page: Page) {
  const csv: URL[] = []
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/payment-journal'), (route) =>
    route.fulfill({
      json: {
        data: ROWS,
        meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: e2eActiveScopeContextDigest(page) },
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/payment-journal/summary'), (route) =>
    route.fulfill({
      json: {
        from: '2026-03-10',
        to: '2026-03-10',
        entryCount: ROWS.length,
        totals: [{ currency: 'EUR', cash: '0.00', card: '89.90', bankTransfer: '1250.00', payout: '-20.00', total: '1319.90', offset: '40.00' }],
        sites: [],
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/payment-journal/export.csv'), (route) => {
    csv.push(new URL(route.request().url()))
    return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: 'Datum;Betrag\n10.03.2026;89,90\n' })
  })
  return { csv }
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test.describe('Payment journal page (AUT-4416)', () => {
  test('WHEN the journal is opened on a phone THEN totals and payments fit the width', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectFlowErrors(page)
    await mockJournal(page)
    await page.goto('/finance/payment-journal')
    await expect(page.getByTestId('journal-total-EUR')).toContainText('1.319,90')
    await expect(page.getByText('RE-1002').first()).toBeVisible()
    await expect(page.getByText('KASSA-4711').first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await attach(page, testInfo, 'payment-journal-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN the CSV is exported THEN the CSV of the filtered journal downloads', async ({ page }, testInfo) => {
    const requests = await mockJournal(page)
    await page.goto('/finance/payment-journal?method=CARD')
    await expect(page.getByText('RE-1002').first()).toBeVisible()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: t.export }).click()
    expect((await download).suggestedFilename()).toBe('zahlungsjournal.csv')
    expect(requests.csv[0].searchParams.get('method')).toBe('CARD')
    await attach(page, testInfo, 'payment-journal-csv-de-1280')
  })
})
