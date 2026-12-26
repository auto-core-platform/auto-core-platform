import { expect, test, type Page } from './fixtures/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const money = deFinance.bankReconciliation.money
const bonus = deFinance.bankReconciliation.bonus
const rules = deFinance.bankReconciliation.rules

const TX = bankTransaction({
  id: 'tx-money-1',
  amount: '250.00',
  remitter_name: 'Johanna Huber',
  reference_text: 'Anzahlung Winterreifen',
  bank_ref: 'REF-MONEY-1',
})

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function openRow(page: Page, bodies: unknown[]) {
  const errors = watchBankErrors(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
  await mockBankReconciliationApis(page, { transaction: TX, suggestions: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill(
      json({
        data: [{ id: 'cus-1', type: 'PRIVATE', first_name: 'Johanna', last_name: 'Huber' }],
        meta: { total: 1, page: 1, pageSize: 10 },
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/customers/cus-1/orders'), (route) =>
    route.fulfill(json({ items: [{ id: 'so-1', kind: 'WORKSHOP_ORDER', label: 'AU-2026-7' }] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/tx-money-1/down-payment'), (route) => {
    bodies.push(route.request().postDataJSON())
    return route.fulfill(json({ id: 'tx-money-1', status: 'MATCHED', version: 2, unallocatedAmount: '0.00', allocations: [] }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/ignore-rules'), (route) =>
    route.fulfill(
      json({ items: [{ id: 'r1', counterpartyName: 'Muster Versicherung AG', ibanLast4: '1234', isCredit: true, reason: 'Versicherung/Leasing' }] }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill(json({ data: [{ id: 'v1', name: 'Teile GmbH', is_active: true }], meta: { total: 1, page: 1, pageSize: 100 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendor-credit-notes'), (route) =>
    route.fulfill(json({ data: [], meta: { page: 1, hasMore: false }, open_total: '0.00' })),
  )
  await page.goto('/finance/bank-reconciliation')
  await page.getByRole('option').first().click()
  return errors
}

const dialogFits = async (page: Page) => {
  await expect(async () => {
    const box = await page.getByRole('dialog').boundingBox()
    expect(box && box.x >= 0 && Math.round(box.x + box.width) <= 375).toBe(true)
  }).toPass()
}

test.describe('Bank reconciliation money without invoice (AUT-2925)', () => {
  test('WHEN a payment says "Anzahlung" THEN the dialog asks for the order and books the down payment (de, 375)', async ({ page }, testInfo) => {
    const bodies: unknown[] = []
    const errors = await openRow(page, bodies)

    await page.getByRole('button', { name: money.open }).click()
    await expect(page.getByTestId('bank-money-order-hint')).toBeVisible()
    await page.getByRole('dialog').getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Johanna Huber' }).click()
    await expect(page.getByText(money.orderHint)).toBeVisible()
    await dialogFits(page)
    await testInfo.attach('bank-customer-money-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('combobox', { name: money.order }).click()
    await page.getByRole('option', { name: /AU-2026-7/ }).click()
    await page.getByRole('button', { name: money.bookDownPayment }).click()

    await expect(page.getByText(money.downPaymentDone)).toBeVisible()
    expect(bodies).toEqual([{ expectedVersion: 1, workshopOrderId: 'so-1' }])
    expect(errors).toEqual([])
  })

  test('WHEN the supplier bonus and the rules are opened THEN both fit a phone (de, 375)', async ({ page }, testInfo) => {
    const errors = await openRow(page, [])

    await page.getByRole('button', { name: bonus.open }).click()
    await page.getByRole('dialog').getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Teile GmbH/ }).click()
    await expect(page.getByText(bonus.reasons.sum)).toBeVisible()
    await expect(page.getByLabel(bonus.document)).toBeVisible()
    await dialogFits(page)
    await testInfo.attach('bank-supplier-bonus-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Escape')

    await page.goto('/finance/bank-reconciliation')
    await page.getByRole('button', { name: rules.open }).click()
    await expect(page.getByText('Muster Versicherung AG')).toBeVisible()
    await dialogFits(page)
    await testInfo.attach('bank-ignore-rules-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
