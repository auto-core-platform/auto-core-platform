import { type TestInfo } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { expect, test } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-4417: received vehicle purchases are their own type on the payables page. */

const t = deFinance.vehiclePayables

const row = {
  id: 'vp-1',
  purchase_number: 'VP-1001',
  seller_name: 'Erika Muster',
  seller_type: 'CUSTOMER',
  amount: '8500.00',
  paid_amount: '0.00',
  open_amount: '8500.00',
  seller_open_amount: '8500.00',
  refund_amount: '0.00',
  due_date: '2031-01-15',
  status: 'OPEN',
  is_overdue: false,
  sale_number: null,
  has_contract: false,
}

test.use({ viewport: { width: 375, height: 812 } })

test('a private vehicle purchase can be opened and paid from the payables page', async ({ page }, testInfo: TestInfo) => {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchase-payables'), (route) =>
    route.fulfill({
      json: {
        data: [row],
        meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
        summary: { open_amount: '8500.00', open_count: 1, overdue_amount: '0.00' },
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchase-payables/vp-1'), (route) =>
    route.fulfill({ json: { ...row, payments: [], offset_invoices: [], methods: ['BANK_TRANSFER', 'OFFSET'], contract: null } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))

  await new AutoCorePage(page, deFinance.payables.title).navigate('/finance/payables?type=vehicle')
  const line = page.getByRole('link', { name: /Erika Muster/ })
  await expect(line).toContainText('8.500,00')
  await expectNoPageScroll(page)
  await testInfo.attach('vehicle-payables-list-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await line.click()

  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: t.actions.recordPayment }).click()
  await expect(dialog.getByRole('button', { name: t.form.save })).toBeEnabled()
  await expect.poll(async () => Math.round((await dialog.getByRole('button', { name: t.form.save }).boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await testInfo.attach('vehicle-payable-record-payment-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('accounting finds a car without a bill and enters it (AUT-4605)', async ({ page }, testInfo: TestInfo) => {
  const missing = {
    id: 'vp-1',
    purchase_number: 'VP-1001',
    seller_name: 'Autohaus Huber GmbH',
    vehicle: 'Volkswagen Golf',
    amount: '20000.00',
    received_at: '2026-01-05T09:00:00.000Z',
    age_days: 12,
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchase-bills/missing'), (route) =>
    route.fulfill({ json: { data: [missing], meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchase-payables/vp-1'), (route) =>
    route.fulfill({
      json: {
        ...row,
        seller_name: missing.seller_name,
        amount: missing.amount,
        open_amount: missing.amount,
        payments: [],
        offset_invoices: [],
        methods: ['BANK_TRANSFER'],
        contract: null,
        bill: null,
        can_enter_bill: true,
        included_vat: '0.00',
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))

  await new AutoCorePage(page, deFinance.payables.title).navigate('/finance/payables?type=vehicle&bills=missing')
  const line = page.getByRole('link', { name: /Autohaus Huber/ })
  await expect(line).toContainText('seit 12 Tagen')
  await expectNoPageScroll(page)
  await testInfo.attach('vehicle-bill-missing-list-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await line.click()

  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: t.actions.enterBill }).click()
  await dialog.getByLabel(t.bill.number).fill('RE-2041')
  await dialog.getByLabel(t.bill.net).fill('20230')
  await expect(dialog.getByRole('radio', { name: t.bill.choose.ACCEPTED })).toBeChecked()
  const save = dialog.getByRole('button', { name: t.form.save })
  await expect.poll(async () => Math.round((await save.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await expectNoPageScroll(page)
  await save.scrollIntoViewIfNeeded()
  await testInfo.attach('vehicle-bill-form-difference-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
