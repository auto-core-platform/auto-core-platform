import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { controlsOutsideTheirCard, controlsShorterThan44 } from './utils/phone-layout'

/** AUT-1828: IBAN and BIC of a vendor with a change history (synthetic data, mocked API). */
const VENDOR_ID = 'vendor-bank-1828'
const IBAN_INPUT = 'at61 1904 3002 3457 3201'
const IBAN_COMPACT = 'AT611904300234573201'
const IBAN_MASKED = 'AT61************3201'
const bank = deFinance.vendors.detail.bank
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

type BankHistory = Array<Record<string, unknown>>

async function mockVendor(page: Page, state: { iban: string | null; bic: string | null }, history: BankHistory) {
  const puts: Array<Record<string, unknown>> = []
  const base = createMockVendor({ id: VENDOR_ID, name: 'Mahle Filter' })
  const detail = () => ({ ...base, ...state, purchase_orders: [], purchase_invoices: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) =>
    route.fulfill(json({ open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill(json(history)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { iban?: string; bic?: string }
      puts.push(body)
      state.iban = body.iban ? body.iban.replace(/\s+/g, '').toUpperCase() : null
      state.bic = body.bic ? body.bic.toUpperCase() : null
      history.unshift({
        field: 'iban',
        oldValue: null,
        newValue: IBAN_MASKED,
        actorEmail: 'buchhaltung@example.test',
        occurredAt: new Date().toISOString(),
      })
    }
    return route.fulfill(json(detail()))
  })
  return puts
}

/** Vendor API calls that answer 4xx/5xx; trackFlowErrors does not watch /api/vendors. */
function trackVendorFailures(page: Page) {
  const failed: string[] = []
  page.on('response', (res) => {
    if (res.url().includes('/api/vendors') && res.status() >= 400) failed.push(`${res.request().method()} ${res.url()} ${res.status()}`)
  })
  return failed
}

async function open(page: Page) {
  await new AutoCorePage(page, 'Mahle Filter').navigate(`/vendors/${VENDOR_ID}`)
  await expect(page.getByTestId('vendor-bank-form')).toBeVisible()
}

/** The card fits the phone screen and its controls are at least 44px high. */
async function expectCardUsableOnPhone(page: Page) {
  const form = page.getByTestId('vendor-bank-form')
  expect(await controlsOutsideTheirCard(form)).toEqual([])
  expect(await controlsShorterThan44(form)).toEqual([])
  const box = await form.boundingBox()
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375)
}

test.describe('Vendor bank details (AUT-1828)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px DE: IBAN and BIC are saved, survive a reload and show who changed them`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = trackFlowErrors(page)
      const vendorFailures = trackVendorFailures(page)
      const puts = await mockVendor(page, { iban: null, bic: null }, [])
      await open(page)
      await expect(page.getByText(bank.historyEmpty)).toBeVisible()
      await testInfo.attach(`vendor-bank-empty-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByLabel(bank.iban, { exact: true }).fill(IBAN_INPUT)
      await page.getByLabel(bank.bic, { exact: true }).fill('bkauatww')
      await page.getByTestId('vendor-bank-form').getByRole('button', { name: bank.save }).click()
      await expect.poll(() => puts.length).toBe(1)
      await expect(page.getByTestId('vendor-bank-history')).toContainText('IBAN geändert am')
      await expect(page.getByTestId('vendor-bank-history')).toContainText('buchhaltung@example.test')
      await expect(page.getByTestId('vendor-bank-history')).toContainText(IBAN_MASKED)

      await page.reload()
      await expect(page.getByLabel(bank.iban, { exact: true })).toHaveValue('AT61 1904 3002 3457 3201')
      await expect(page.getByLabel(bank.bic, { exact: true })).toHaveValue('BKAUATWW')
      if (width < 600) await expectCardUsableOnPhone(page)
      await testInfo.attach(`vendor-bank-saved-history-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
      expect(vendorFailures).toEqual([])
    })
  }

  test('375px DE: an invalid IBAN shows the error at the field and is not sent', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    const errors = trackFlowErrors(page)
      const vendorFailures = trackVendorFailures(page)
    const puts = await mockVendor(page, { iban: null, bic: null }, [])
    await open(page)

    await page.getByLabel(bank.iban, { exact: true }).fill('AT611904300234573202')
    await page.getByTestId('vendor-bank-form').getByRole('button', { name: bank.save }).click()

    const alert = page.locator('#vendor-iban-error')
    await expect(alert).toHaveText(deErrors.codes.VENDOR_IBAN_INVALID)
    await expect(page.getByLabel(bank.iban, { exact: true })).toHaveAttribute('aria-invalid', 'true')
    expect(puts).toEqual([])
    await expectCardUsableOnPhone(page)
    await testInfo.attach('vendor-bank-invalid-iban-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
      expect(vendorFailures).toEqual([])
  })

  test('1280px DE: existing bank details are shown in blocks with the change history', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockVendor(page, { iban: IBAN_COMPACT, bic: 'BKAUATWW' }, [
      { field: 'iban', oldValue: 'AT00************0000', newValue: IBAN_MASKED, actorEmail: 'buchhaltung@example.test', occurredAt: '2026-03-02T09:30:00.000Z' },
    ])
    await open(page)

    await expect(page.getByLabel(bank.iban, { exact: true })).toHaveValue('AT61 1904 3002 3457 3201')
    await expect(page.getByTestId('vendor-bank-history')).toContainText('AT00************0000 → AT61************3201')
    await testInfo.attach('vendor-bank-existing-history-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
