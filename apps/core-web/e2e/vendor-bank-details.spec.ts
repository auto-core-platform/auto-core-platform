import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { controlsOutsideTheirCard, controlsShorterThan44 } from './utils/phone-layout'
import { DE_SHELL } from './helpers/de-shell'

/** AUT-1828: IBAN and BIC of a vendor with a change history (synthetic data, mocked API). */
const VENDOR_ID = 'vendor-bank-1828'
const IBAN_INPUT = 'at61 1904 3002 3457 3201'
const IBAN_COMPACT = 'AT611904300234573201'
const IBAN_MASKED = 'AT61************3201'
const bank = deFinance.vendors.detail.bank
const historyTexts = deFinance.vendors.detail.history
const ACTOR = { actorName: 'Berta Buch', actorEmail: 'buchhaltung@example.test' }
const ibanChange = (oldValue: string | null, newValue: string) => ({ field: 'iban', hasValues: true, oldValue, newValue })
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

type BankHistory = Array<Record<string, unknown>>

async function mockVendor(page: Page, state: { iban: string | null; bic: string | null }, history: BankHistory, duplicates: unknown[] = []) {
  const puts: Array<Record<string, unknown>> = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/duplicates'), (route) => route.fulfill(json(duplicates)))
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
      // Only changed fields are sent (AUT-3701).
      if ('iban' in body) state.iban = body.iban ? body.iban.replace(/\s+/g, '').toUpperCase() : null
      if ('bic' in body) state.bic = body.bic ? body.bic.toUpperCase() : null
      history.unshift({
        action: 'UPDATE',
        ...ACTOR,
        occurredAt: new Date().toISOString(),
        changes: [ibanChange(null, IBAN_MASKED)],
        confirmation: null,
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
      await expect(page.getByText(historyTexts.empty)).toBeVisible()
      await testInfo.attach(`vendor-bank-empty-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByLabel(bank.iban, { exact: true }).fill(IBAN_INPUT)
      await page.getByLabel(bank.bic, { exact: true }).fill('bkauatww')
      await page.getByTestId('vendor-save-bar').getByRole('button', { name: deFinance.vendors.detail.saveBar.save }).click()
      await expect.poll(() => puts.length).toBe(1)
      await expect(page.getByTestId('vendor-history')).toContainText('Geändert von Berta Buch')
      await expect(page.getByTestId('vendor-history')).toContainText('buchhaltung@example.test')
      await expect(page.getByTestId('vendor-history')).toContainText(IBAN_MASKED)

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

  test('1280px DE: existing bank details are shown in blocks with the change history', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockVendor(page, { iban: IBAN_COMPACT, bic: 'BKAUATWW' }, [
      { action: 'UPDATE', ...ACTOR, occurredAt: '2026-03-02T09:30:00.000Z', changes: [ibanChange('AT00************0000', IBAN_MASKED)], confirmation: null },
    ])
    await open(page)

    await expect(page.getByLabel(bank.iban, { exact: true })).toHaveValue('AT61 1904 3002 3457 3201')
    await expect(page.getByTestId('vendor-history')).toContainText('AT00************0000 → AT61************3201')
    await testInfo.attach('vendor-bank-existing-history-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})

test.describe('Vendor history (AUT-3726)', () => {
  test('375px DE: WHEN a vendor was created with an IBAN and changed later THEN one history names the person', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 1600 })
    const errors = trackFlowErrors(page)
    const vendorFailures = trackVendorFailures(page)
    await mockVendor(page, { iban: IBAN_COMPACT, bic: null }, [
      {
        action: 'UPDATE',
        ...ACTOR,
        occurredAt: '2026-03-03T09:30:00.000Z',
        changes: [
          { field: 'paymentTermDays', hasValues: true, oldValue: null, newValue: '30' },
          { field: 'accountNumber', hasValues: true, oldValue: '70001', newValue: '70002' },
          { field: 'address', hasValues: false, oldValue: null, newValue: null },
        ],
        confirmation: null,
      },
      { action: 'CREATE', ...ACTOR, occurredAt: '2026-03-02T09:30:00.000Z', changes: [ibanChange(null, IBAN_MASKED)], confirmation: null },
    ])
    await open(page)

    const card = page.getByTestId('vendor-history-card')
    await expect(card).toContainText('Angelegt von Berta Buch (buchhaltung@example.test)')
    await expect(card).toContainText(`IBAN ${IBAN_MASKED}`)
    await expect(card).toContainText(`${historyTexts.fields.address} geändert`)
    await expect(async () => {
      const box = await card.boundingBox()
      expect(Math.round((box?.x ?? 0) + (box?.width ?? 0))).toBeLessThanOrEqual(375)
    }).toPass()
    await card.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await testInfo.attach('vendor-history-card-de-375', { body: await card.screenshot(), contentType: 'image/png' })
    expect(errors.consoleErrors).toEqual([])
    expect(errors.failedResponses).toEqual([])
    expect(vendorFailures).toEqual([])
  })
})

test('375px DE: an IBAN of another vendor is hinted with reason and link, saving stays possible (AUT-3707)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 })
  const errors = trackFlowErrors(page)
  const vendorFailures = trackVendorFailures(page)
  const twin = { id: 'vendor-twin', name: 'Teile Müller GmbH', accountNumber: null, matchedOn: ['iban'] }
  const puts = await mockVendor(page, { iban: null, bic: null }, [], [twin])
  await open(page)

  await page.getByLabel(bank.iban, { exact: true }).fill(IBAN_INPUT)
  const hint = page.getByTestId('vendor-duplicate-hint')
  await expect(hint).toContainText('Teile Müller GmbH')
  await expect(hint).toContainText(deFinance.vendors.dialog.duplicateMatchIban)
  await expect(hint.getByRole('link')).toHaveAttribute('href', '/vendors/vendor-twin')
  await expectCardUsableOnPhone(page)
  await testInfo.attach('vendor-page-duplicate-iban-hint-de-375', { body: await shootPaymentCard(page), contentType: 'image/png' })

  await page.getByTestId('vendor-save-bar').getByRole('button', { name: deFinance.vendors.detail.saveBar.save }).click()
  await expect.poll(() => puts.length).toBe(1)
  expect(errors.consoleErrors).toEqual([])
  expect(errors.failedResponses).toEqual([])
  expect(vendorFailures).toEqual([])
})

/** Screenshot of the payment card (form), centred so the fixed bars and toasts stay off it. */
async function shootPaymentCard(page: Page) {
  const card = page.getByTestId('vendor-bank-form').locator('xpath=..')
  await card.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  return card.screenshot()
}

test.describe('Vendor bank confirmation and right (AUT-3702)', () => {
  const NEW_IBAN = 'DE89 3704 0044 0532 0130 00'
  const stored = () => ({ iban: IBAN_COMPACT, bic: 'BKAUATWW' })

  for (const width of [375, 1280]) {
    test(`${width}px DE: a new IBAN is saved only with the phone confirmation, which the history shows`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1600 })
      const errors = trackFlowErrors(page)
      const vendorFailures = trackVendorFailures(page)
      const history: BankHistory = []
      const puts = await mockVendor(page, stored(), history)
      await open(page)

      await page.getByLabel(bank.iban, { exact: true }).fill(NEW_IBAN)
      const save = page.getByTestId('vendor-save-bar').getByRole('button', { name: deFinance.vendors.detail.saveBar.save })
      await expect(save).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(bank.confirmMissing)
      await testInfo.attach(`vendor-bank-confirmation-required-de-${width}`, { body: await shootPaymentCard(page), contentType: 'image/png' })

      await page.getByLabel(`${bank.confirmName} *`).fill('Frau Huber')
      await page.getByLabel(`${bank.confirmDate} *`).fill('15.01.2020')
      if (width < 600) await expectCardUsableOnPhone(page)
      history.push({
        action: 'UPDATE',
        ...ACTOR,
        occurredAt: '2026-03-02T09:30:00.000Z',
        changes: [ibanChange(IBAN_MASKED, 'DE89**************3000')],
        confirmation: { contactName: 'Frau Huber', confirmedOn: '2020-01-15' },
      })
      await save.click()
      await expect.poll(() => puts.length).toBe(1)
      expect(puts[0]).toMatchObject({ bankConfirmation: { contactName: 'Frau Huber', confirmedOn: '2020-01-15' } })
      await expect(page.getByTestId('vendor-history')).toContainText('Frau Huber')
      await testInfo.attach(`vendor-bank-confirmation-history-de-${width}`, { body: await page.getByTestId('vendor-history-card').screenshot(), contentType: 'image/png' })
      expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
      expect(vendorFailures).toEqual([])
    })

    test(`${width}px DE: Verkauf sees the bank details masked and cannot change them`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1600 })
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
      await mockVendor(page, { iban: IBAN_MASKED, bic: 'BKAU****' }, [])
      await open(page)

      await expect(page.getByLabel(bank.iban, { exact: true })).toHaveAttribute('readonly', '')
      await expect(page.getByText(bank.readOnlyHint)).toBeVisible()
      await expect(page.getByTestId('vendor-save-bar')).toHaveCount(0)
      await testInfo.attach(`vendor-bank-readonly-sales-de-${width}`, { body: await shootPaymentCard(page), contentType: 'image/png' })
    })
  }
})

test.describe('Unsaved input on the vendor page (AUT-3709)', () => {
  const unsaved = deFinance.vendors.detail.unsaved
  const address = deFinance.vendors.detail.address
  const terms = deFinance.vendors.detail.paymentTerms
  const CARDS = [
    { card: 'address', form: 'vendor-address-form', label: address.street, value: 'Ringstraße 1' },
    { card: 'bank', form: 'vendor-bank-form', label: bank.iban, value: IBAN_INPUT },
    { card: 'terms', form: 'vendor-payment-terms-form', label: terms.netDays, value: '30' },
  ]

  async function mockCustomers(page: Page) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 20, pageCount: 0 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), (route) =>
      route.fulfill(json({ count: 0, isCapped: false })),
    )
  }

  /** Starts on the customer list and moves to the vendor inside the app, so that "back" stays in the app. */
  async function openWithHistory(page: Page) {
    await mockCustomers(page)
    await new AutoCorePage(page, 'Kunden').navigate('/customers')
    await page.evaluate((path) => {
      window.history.pushState({ idx: 1, key: 'vendor', usr: null }, '', path)
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
    }, `/vendors/${VENDOR_ID}`)
    await expect(page.getByTestId('vendor-bank-form')).toBeVisible()
  }

  for (const { card, form, label, value } of CARDS) {
    test(`WHEN the ${card} card is changed THEN sidebar, browser back, Strg+K and reload ask and Zurück keeps the input`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      const errors = trackFlowErrors(page)
      const vendorFailures = trackVendorFailures(page)
      const puts = await mockVendor(page, { iban: null, bic: null }, [])
      await openWithHistory(page)
      const dialog = page.getByRole('alertdialog')
      const field = page.getByTestId(form).getByLabel(label, { exact: true })
      const back = async () => {
        await dialog.getByRole('button', { name: unsaved.back }).click()
        await expect(dialog).toHaveCount(0)
        await expect(page).toHaveURL(new RegExp(`/vendors/${VENDOR_ID}$`))
        await expect(field).toHaveValue(value)
      }

      await field.fill(value)
      await expect(page.getByText(unsaved.badge, { exact: true })).toHaveCount(1)

      await page
        .getByRole('navigation', { name: DE_SHELL.mainNavigation })
        .getByRole('link', { name: DE_SHELL.modules.customers, exact: true })
        .first()
        .click()
      await expect(dialog).toContainText(unsaved.title)
      await testInfo.attach(`vendor-unsaved-${card}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
      await back()

      await page.goBack()
      await expect(dialog).toContainText(unsaved.title)
      await back()

      await page.keyboard.press('Control+k')
      await page.getByRole('dialog').getByRole('combobox').fill(DE_SHELL.modules.customers)
      await page.getByRole('dialog').getByRole('option', { name: DE_SHELL.modules.customers }).first().click()
      await expect(dialog).toContainText(unsaved.title)
      await back()

      const reloadQuestion = page.waitForEvent('dialog')
      await page.evaluate(() => void setTimeout(() => window.location.reload()))
      const question = await reloadQuestion
      expect(question.type()).toBe('beforeunload')
      await question.dismiss()
      await expect(field).toHaveValue(value)

      expect(puts).toEqual([])
      expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
      expect(vendorFailures).toEqual([])
    })
  }

  test('375px DE: WHEN Speichern is chosen on browser back THEN the address is saved and the page is left', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackFlowErrors(page)
    const vendorFailures = trackVendorFailures(page)
    const puts = await mockVendor(page, { iban: null, bic: null }, [])
    await openWithHistory(page)

    await page.getByLabel(address.street, { exact: true }).fill('Ringstraße 1')
    await page.goBack()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(address.title)
    expect(await controlsShorterThan44(dialog)).toEqual([])
    await testInfo.attach('vendor-unsaved-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: unsaved.save }).click()
    await expect(page).toHaveURL(/\/customers$/)
    expect(puts).toHaveLength(1)
    expect(puts[0]).toMatchObject({ addressStreet: 'Ringstraße 1' })
    expect(errors.consoleErrors).toEqual([])
    expect(errors.failedResponses).toEqual([])
    expect(vendorFailures).toEqual([])
  })
})
