import { readFileSync } from 'node:fs'
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-2771: the CSV of /finance/payables and /purchase-bills holds plain dates and numbers Excel (de) can sum. */

const DATE = /^\d{2}\.\d{2}\.\d{4}$/
const AMOUNT = /^\d+,\d{2}$/

/** Calendar day in Europe/Vienna shifted by `offsetDays` (the app counts days in that zone). */
function viennaDay(offsetDays: number): string {
  const date = new Date(`${formatLocalDateInZone(new Date(), 'Europe/Vienna')}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

const deDay = (iso: string) => iso.split('-').reverse().join('.')

const vendor = createMockVendor({ id: 'v-csv', name: 'Teile GmbH' })
const base = { vendor, vendor_id: vendor.id, status: 'POSTED' as const }
const OVERDUE = {
  ...createMockPurchaseBill({ ...base, id: 'csv-overdue', vendor_invoice_number: 'ER-OVERDUE', due_date: viennaDay(-10), skonto_deadline: null }),
  total_amount: '1200.00', net_amount: '1000.00', tax_amount: '200.00', paid_amount: '400.00', open_amount: '800.00',
}
const LATER = {
  ...createMockPurchaseBill({ ...base, id: 'csv-later', vendor_invoice_number: 'ER-LATER', due_date: viennaDay(20), skonto_deadline: viennaDay(3) }),
  total_amount: '120.00', net_amount: '100.00', tax_amount: '20.00', paid_amount: '0.00', open_amount: '120.00',
}
const ROWS = [OVERDUE, LATER]

async function mockPage(page: Page) {
  await mockCursorList(page, { path: '/api/purchase-invoices', rows: ROWS })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/summary'), (route) => {
    const bucket = { count: 0, amount: '0.00' }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ open: bucket, overdue: bucket, due_soon: bucket }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [vendor], total: 1, page: 1, pageSize: 20 }) }),
  )
}

/** The downloaded file as header plus one record per bill (no cell here contains the separator). */
async function exportCsv(page: Page) {
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: deCommon.dataTable.exportCsv }).click()
  const content = readFileSync((await (await downloadPromise).path())!, 'utf8').replace(/^\uFEFF/, '')
  const [header, ...lines] = content.split('\r\n').filter(Boolean).map((line) => line.split(';'))
  return { header, records: lines.map((cells) => Object.fromEntries(header.map((name, index) => [name, cells[index]]))) }
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const p = deFinance.payables.columns
const c = deFinance.columns
const daysOverdue = deFinance.receivables.columns.daysOverdue
const currency = deFinance.legacyOpenItems.csv.currency

test.use({ viewport: { width: 1280, height: 812 } })

test('payables CSV: due date, days overdue, open amount and currency are separate Excel cells', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockPage(page)
  await new AutoCorePage(page, deFinance.payables.title).navigate('/finance/payables')
  await expect(page.getByText('ER-LATER')).toBeVisible()

  const { header, records } = await exportCsv(page)

  expect(header).toEqual([p.vendor, p.billNumber, p.dueDate, daysOverdue, p.openAmount, currency, p.skontoDeadline, p.skontoRate, p.skontoAmount])
  const byNumber = Object.fromEntries(records.map((record) => [record[p.billNumber], record]))
  expect(byNumber['ER-OVERDUE']).toMatchObject({ [p.dueDate]: deDay(viennaDay(-10)), [daysOverdue]: '10', [p.openAmount]: '800,00', [currency]: 'EUR', [p.skontoDeadline]: '' })
  expect(byNumber['ER-LATER']).toMatchObject({ [daysOverdue]: '0', [p.openAmount]: '120,00', [p.skontoDeadline]: deDay(viennaDay(3)) })
  for (const record of records) {
    expect(record[p.dueDate]).toMatch(DATE)
    expect(record[p.openAmount]).toMatch(AMOUNT)
  }
  expect(errors).toEqual([])
  await attach(testInfo, 'payables-csv-export-de-1280', page)
})

test('purchase bills CSV: due date alone, net, VAT, open amount and currency as own columns', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockPage(page)
  await new AutoCorePage(page, deFinance.purchaseBills.list.title).navigate('/purchase-bills')
  await expect(page.getByText('ER-LATER')).toBeVisible()

  const { header, records } = await exportCsv(page)

  expect(header).toEqual([
    c.internalNumber, c.billNumber, c.vendor, c.issueDate, c.dueDate, daysOverdue,
    c.netColumn, deFinance.purchaseBills.detail.totals.tax, c.totalAmount, c.openAmount, currency, c.status,
  ])
  const byNumber = Object.fromEntries(records.map((record) => [record[c.billNumber], record]))
  expect(byNumber['ER-OVERDUE']).toMatchObject({
    [c.dueDate]: deDay(viennaDay(-10)), [daysOverdue]: '10', [c.netColumn]: '1000,00',
    [deFinance.purchaseBills.detail.totals.tax]: '200,00', [c.totalAmount]: '1200,00', [c.openAmount]: '800,00',
    [c.status]: deFinance.purchaseBills.list.statusPartiallyPaid,
  })
  for (const record of records) {
    expect(record[c.dueDate]).toMatch(DATE)
    for (const amount of [c.netColumn, c.totalAmount, c.openAmount]) expect(record[amount]).toMatch(AMOUNT)
  }
  expect(errors).toEqual([])
  await attach(testInfo, 'purchase-bills-csv-export-de-1280', page)
})
