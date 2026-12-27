import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { addDays, format, subDays } from 'date-fns'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories';
import { trackFlowErrors } from './helpers/flow-errors'
import { DE_FINANCE } from './helpers/de-finance'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { pageOverflow } from './utils/phone-layout'

/** AUT-1537: vendor payment terms drive due date and Skonto of a purchase bill (synthetic data). */
const VENDOR_ID = 'vendor-terms-1537'
const ISO = 'yyyy-MM-dd'
const DE_DATE = 'dd.MM.yyyy'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

type Vendor = ReturnType<typeof createMockVendor>

async function mockVendor(page: Page, vendor: Vendor) {
  const puts: Array<Record<string, unknown>> = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      puts.push(body)
      Object.assign(vendor, {
        payment_term_days: body.paymentTermDays ?? null,
        skonto_days: body.skontoDays ?? null,
        skonto_percent: body.skontoPercent == null ? null : String(body.skontoPercent),
      })
    }
    return route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [] }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
  return puts
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

async function startBill(page: Page, invoiceDate: Date) {
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new')
  await page.getByRole('combobox').first().click()
  await page.getByRole('option', { name: 'Mahle Filter' }).click()
  await page.getByLabel(deFinance.purchaseBills.form.invoiceDate).fill(format(invoiceDate, ISO))
}

test.describe('Vendor payment terms on purchase bill (AUT-1537)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px DE: 14/2/30 vendor, invoice dated yesterday: due date and Skonto follow the invoice date`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = trackFlowErrors(page)
      await mockVendor(
        page,
        createMockVendor({ id: VENDOR_ID, name: 'Mahle Filter', payment_term_days: 30, skonto_days: 14, skonto_percent: '2.00' }),
      )
      const yesterday = subDays(new Date(), 1)
      await startBill(page, yesterday)

      await expect(page.getByLabel(deFinance.purchaseBills.form.dueDate)).toHaveValue(format(addDays(yesterday, 30), 'dd.MM.yyyy'))
      const hint = page.getByTestId('bill-skonto-hint')
      await expect(hint).toContainText(`Skonto bis ${format(addDays(yesterday, 14), DE_DATE)}: 2 %`)
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await shot(page, testInfo, `bill-vendor-terms-due-skonto-de-${width}`)
      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  }

  test('375px DE: vendor detail saves payment terms and rejects half a Skonto', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackFlowErrors(page)
    const puts = await mockVendor(page, createMockVendor({ id: VENDOR_ID, name: 'Mahle Filter' }))
    await new AutoCorePage(page, 'Mahle Filter').navigate(`/vendors/${VENDOR_ID}`)
    const labels = deFinance.vendors.detail.paymentTerms

    const form = page.getByTestId('vendor-payment-terms-form')
    await expect(form).toBeVisible()
    await form.getByLabel(labels.skontoDays).fill('14')
    await form.getByRole('button', { name: labels.save }).click()
    await expect(form.getByRole('alert')).toHaveText(labels.errors.skontoPair)
    expect(puts).toHaveLength(0)
    await shot(page, testInfo, 'vendor-payment-terms-invalid-de-375')

    await form.getByLabel(labels.netDays).fill('30')
    await form.getByLabel(labels.skontoPercent).fill('2')
    const saved = page.waitForResponse((res) => res.request().method() === 'PUT' && res.url().includes(`/api/vendors/${VENDOR_ID}`))
    await form.getByRole('button', { name: labels.save }).click()
    await saved

    expect(puts[0]).toMatchObject({ paymentTermDays: 30, skontoDays: 14, skontoPercent: 2 })
    await expect(page.getByText(labels.saved)).toBeVisible()
    // The saved vendor refetch remounts the card: measure only once it is stable again.
    await expect(form).toBeVisible()
    await expect
      .poll(async () => {
        const box = await form.boundingBox()
        return box ? box.x + box.width : 9999
      })
      .toBeLessThanOrEqual(375)
    await expect
      .poll(async () => (await form.getByRole('button').first().boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(44)
    await shot(page, testInfo, 'vendor-payment-terms-saved-de-375')
    expect(errors.consoleErrors).toEqual([])
    expect(errors.failedResponses).toEqual([])
  })

  test('375px DE: AUT-3260 WHEN the invoice date of a saved draft changes THEN the due date follows, a typed one is offered to replace', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackFlowErrors(page)
    const vendor = createMockVendor({ id: VENDOR_ID, name: 'Mahle Filter', payment_term_days: 14 })
    await mockVendor(page, vendor)
    const saved = subDays(new Date(), 7)
    const bill = createMockPurchaseBill({
      id: 'bill-3260',
      vendor_id: VENDOR_ID,
      vendor,
      invoice_date: format(saved, ISO),
      due_date: format(addDays(saved, 14), ISO),
      lines: [],
    })
    const patches: Array<Record<string, unknown>> = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${bill.id}`), (route) => {
      if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill(json(bill))
    })
    await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${bill.id}`)
    const invoiceDate = page.getByLabel(deFinance.purchaseBills.form.invoiceDate)
    const dueDate = page.getByLabel(deFinance.purchaseBills.form.dueDate)
    await expect(page.getByRole('combobox').first()).toContainText('Mahle Filter')
    await expect(dueDate).toHaveValue(format(addDays(saved, 14), DE_DATE))

    const earlier = subDays(saved, 30)
    await invoiceDate.fill(format(earlier, ISO))
    await invoiceDate.blur()
    await expect(dueDate).toHaveValue(format(addDays(earlier, 14), DE_DATE))
    await expect.poll(() => String(patches.at(-1)?.dueDate).slice(0, 10)).toBe(format(addDays(earlier, 14), ISO))

    await dueDate.fill(format(addDays(earlier, 60), ISO))
    await dueDate.blur()
    const suggestion = format(addDays(earlier, 14), DE_DATE)
    const apply = page.getByRole('button', {
      name: deFinance.purchaseBills.form.applyPaymentTerm.replace('{{date}}', suggestion),
    })
    await expect(apply).toBeVisible()
    await expect.poll(async () => Math.round((await apply.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await apply.scrollIntoViewIfNeeded()
    await testInfo.attach('bill-draft-due-suggestion-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await apply.click()
    await expect(dueDate).toHaveValue(suggestion)
    await expect(apply).toBeHidden()
    await expect.poll(() => String(patches.at(-1)?.dueDate).slice(0, 10)).toBe(format(addDays(earlier, 14), ISO))
    expect(errors.consoleErrors).toEqual([])
    expect(errors.failedResponses).toEqual([])
  })
})
