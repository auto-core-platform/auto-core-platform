import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }

/** AUT-1583: the draft editor flags invalid lines before saving and keeps "issue" locked. */
const INVOICE_ID = 'inv-validation-1'

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  sales_order_id: 'so-validation-1',
  customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com' },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '50.00',
  total_tax: '10.00',
  total_gross: '60.00',
  items: [
    { id: 'line-1', description: 'Brake pads', quantity: '1', unit_price: '50', tax_rate: '20', line_total: '50' },
  ],
}

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function openDraft(
  page: Page,
  lang: 'de' | 'en',
  width: number,
  items: Array<(typeof draft.items)[number] & Record<string, string>> = draft.items,
  allowedTaxRates: number[] = [20, 13, 10, 0],
) {
  const patches: string[] = []
  const problems = watchForErrors(page)
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [UI_LANGUAGE_STORAGE_KEY, lang] as const,
  )
  await page.setViewportSize({ width, height: 900 })
  // Background shell calls have no backend in this spec.
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/hr/leave/pending']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postData() ?? '')
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...draft, items, allowed_tax_rates: allowedTaxRates }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-validation-1'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'so-validation-1', status: 'CONFIRMED' }),
    }),
  )
  await page.goto(`/sales/invoices/${INVOICE_ID}/edit`)
  await expect(page.locator('input[inputmode="decimal"]').first()).toBeVisible()
  return { patches, problems }
}

test.describe('Invoice draft editor line validation (AUT-1583)', () => {
  for (const { lang, copy, width } of [{ lang: 'de', copy: deSales, width: 375 }] as const) {
    test(`${lang} ${width}px: quantity -2 shows a field error, finalize stays locked, nothing is saved`, { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
      const { patches, problems } = await openDraft(page, lang, width)
      await page.locator('input[inputmode="decimal"]').first().fill('-2')

      await expect(page.getByText(copy.invoiceEditor.lineItemsTable.errors.quantity)).toBeVisible()
      await expect(page.getByRole('button', { name: copy.invoices.draft.finalize })).toBeDisabled()
      await page.waitForTimeout(1500)
      expect(patches).toEqual([])
      expect(problems).toEqual([])
      await expectNoPageScroll(page)
      await page.getByText(copy.invoiceEditor.lineItemsTable.errors.quantity).scrollIntoViewIfNeeded()
      await testInfo.attach(`invoice-draft-quantity-error-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`${lang} ${width}px: whitespace description and negative total are flagged`, async ({ page }, testInfo) => {
      const { patches, problems } = await openDraft(page, lang, width)
      await page.getByPlaceholder(copy.invoiceEditor.lineItemsTable.descriptionPlaceholder).fill('   ')
      await expect(page.getByText(copy.invoiceEditor.lineItemsTable.errors.description)).toBeVisible()
      await testInfo.attach(`invoice-draft-description-error-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByPlaceholder(copy.invoiceEditor.lineItemsTable.descriptionPlaceholder).fill('Brake pads')
      await page.locator('input[id$="-price"]').first().fill('-50')
      await expect(page.getByText(copy.invoiceEditor.lineItemsTable.errors.totalNegative)).toBeVisible()
      await expect(page.getByRole('button', { name: copy.invoices.draft.finalize })).toBeDisabled()
      await page.waitForTimeout(1500)
      expect(patches).toEqual([])
      expect(problems).toEqual([])
      await testInfo.attach(`invoice-draft-negative-total-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  for (const { lang, copy, common, width } of [{ lang: 'de', copy: deSales, common: deCommon, width: 375 }, { lang: 'en', copy: enSales, common: enCommon, width: 1280 }] as const) {
    test(`${lang} ${width}px: VAT rate is a select of 20/13/10/0 and saves the chosen rate (AUT-1607)`, async ({ page }, testInfo) => {
      const { patches, problems } = await openDraft(page, lang, width)
      const select = page.getByLabel(copy.invoiceEditor.lineItemsTable.tax, { exact: true })
      await expect(select.locator('option')).toHaveText(['20 %', '13 %', '10 %', '0 %'])
      await select.selectOption('13')
      await expect.poll(() => patches.length).toBeGreaterThan(0)
      expect(JSON.parse(patches[0]).items[0].taxRate).toBe(13)
      await expect(page.getByRole('button', { name: copy.invoices.draft.finalize })).toBeEnabled()
      expect(problems).toEqual([])
      await select.scrollIntoViewIfNeeded()
      await expect(select).toHaveValue('13')
      await testInfo.attach(`invoice-draft-tax-select-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    if (width !== 1280) {
      test(`${lang} ${width}px: a stored 33 % rate is flagged, finalize stays locked, nothing is saved (AUT-1607)`, async ({ page }, testInfo) => {
        const { patches, problems } = await openDraft(page, lang, width, [{ ...draft.items[0], tax_rate: '33' }])
        const finalizeButton = page.getByRole('button', { name: copy.invoices.draft.finalize })
        await expect(finalizeButton).toBeDisabled()
        await expect(page.getByTestId('disabled-reason')).toHaveText(copy.invoices.draft.blockReason.taxRate.replace('{{position}}', '1'))
        await expect(page.getByText(common.documentSave.invalid)).toHaveCount(0)
        await testInfo.attach(`invoice-draft-tax-invalid-finalize-locked-${lang}-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        const error = page.getByText(copy.invoiceEditor.lineItemsTable.errors.taxRate)
        await error.scrollIntoViewIfNeeded()
        await expect(error).toBeVisible()
        await page.waitForTimeout(1500)
        expect(patches).toEqual([])
        expect(problems).toEqual([])
        await testInfo.attach(`invoice-draft-tax-invalid-${lang}-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }

    if (width !== 1280) {
      test(`${lang} ${width}px: a DE legal entity offers 19/7/0 and keeps a 19 % draft editable (AUT-1607)`, async ({ page }, testInfo) => {
        const { patches, problems } = await openDraft(page, lang, width, [{ ...draft.items[0], tax_rate: '19' }], [19, 7, 0])
        const select = page.getByLabel(copy.invoiceEditor.lineItemsTable.tax, { exact: true })
        await expect(select.locator('option')).toHaveText(['19 %', '7 %', '0 %'])
        await expect(page.getByText(copy.invoiceEditor.lineItemsTable.errors.taxRate)).toHaveCount(0)
        await expect(page.getByRole('button', { name: copy.invoices.draft.finalize })).toBeEnabled()
        await select.selectOption('7')
        await expect.poll(() => patches.length).toBeGreaterThan(0)
        expect(JSON.parse(patches[0]).items[0].taxRate).toBe(7)
        expect(problems).toEqual([])
        await select.scrollIntoViewIfNeeded()
        await expect(select).toHaveValue('7')
        await testInfo.attach(`invoice-draft-tax-select-de-entity-${lang}-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  }

  for (const { lang, copy, width } of [{ lang: 'de', copy: deSales, width: 375 }, { lang: 'en', copy: enSales, width: 1280 }] as const) {
    test(`${lang} ${width}px: removing a line offers Undo, which restores it, and the last line cannot be removed (AUT-1611)`, async ({ page }, testInfo) => {
      const two = [
        draft.items[0],
        { id: 'line-2', description: 'Brake disc', quantity: '2', unit_price: '30', tax_rate: '20', line_total: '60', catalog_item_id: 'cat-2', line_discount_type: 'PERCENTAGE', line_discount_value: '10' },
      ]
      const { patches, problems } = await openDraft(page, lang, width, two)
      const lines = copy.invoiceEditor.lineItemsTable
      const descriptions = page.getByPlaceholder(lines.descriptionPlaceholder)
      await expect(descriptions).toHaveCount(2)
      await expect(page.getByText(lines.lastLineHint)).toHaveCount(0)

      await page.getByRole('button', { name: lines.removeLineAria.replace('{{index}}', '2') }).click()
      await expect(descriptions).toHaveCount(1)
      await expect(page.getByText(lines.lineRemoved)).toBeVisible()
      await expect(page.getByText(lines.lastLineHint)).toBeVisible()
      await expect(page.getByRole('button', { name: lines.removeLineAria.replace('{{index}}', '1') })).toBeDisabled()
      await testInfo.attach(`invoice-draft-line-removed-undo-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      // The autosave is held back while Undo is possible, so the server still has the discounted line.
      await page.waitForTimeout(1500)
      expect(patches).toHaveLength(0)

      await page.getByRole('button', { name: lines.undoRemoveLine }).click()
      await expect(descriptions).toHaveCount(2)
      await expect(descriptions.nth(1)).toHaveValue('Brake disc')
      await expect(page.locator('input[inputmode="decimal"]').nth(2)).toHaveValue('2')
      await expect(page.getByTestId('invoice-line-discount-1')).toContainText('10 %')
      await expect(page.getByText(lines.lastLineHint)).toHaveCount(0)
      await testInfo.attach(`invoice-draft-line-restored-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      // The restored draft equals the saved one: nothing is sent, so no discount can be lost.
      await page.waitForTimeout(1500)
      expect(patches).toHaveLength(0)

      // Without Undo the removal is saved once the toast has closed (sonner keeps a hovered toast open).
      await page.mouse.move(0, 0)
      await page.getByRole('button', { name: lines.removeLineAria.replace('{{index}}', '2') }).click()
      await expect(descriptions).toHaveCount(1)
      await expect.poll(() => patches.length, { timeout: 15_000 }).toBe(1)
      const saved = JSON.parse(patches[0])
      expect(saved.items).toHaveLength(1)
      expect(saved.items[0].description).toBe('Brake pads')
      expect(problems).toEqual([])
    })
  }
})

test.describe('Invoice draft held-back input (AUT-2379)', () => {
  for (const { lang, copy, common, width } of [
    { lang: 'de', copy: deSales, common: deCommon, width: 375 },
    { lang: 'en', copy: enSales, common: enCommon, width: 1280 },
  ] as const) {
    test(`WHEN quantity is 0 at ${width}px (${lang}) THEN the save status says not saved and a reason sits under the disabled button; fixing it clears both`, { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
      const { patches, problems } = await openDraft(page, lang, width)
      const finalize = page.getByRole('button', { name: copy.invoices.draft.finalize })
      const reason = page.getByTestId('disabled-reason')
      await expect(reason).toHaveCount(0)

      await page.locator('input[inputmode="decimal"]').first().fill('0')

      await expect(page.getByText(common.documentSave.invalid)).toBeVisible()
      await expect(page.getByText(common.documentSave.saved)).toHaveCount(0)
      await expect(finalize).toBeDisabled()
      await expect(reason).toHaveText(copy.invoices.draft.blockReason.quantity.replace('{{position}}', '1'))
      await expect(finalize).toHaveAttribute('aria-describedby', 'invoice-finalize-reason')
      await page.waitForTimeout(1500)
      expect(patches).toEqual([])
      await testInfo.attach(`invoice-draft-held-back-invalid-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.locator('input[inputmode="decimal"]').first().fill('2')

      await expect(page.getByText(common.documentSave.saved)).toBeVisible()
      await expect(reason).toHaveCount(0)
      await expect(finalize).toBeEnabled()
      expect(JSON.parse(patches[0]).items[0].quantity).toBe(2)
      expect(problems).toEqual([])
      await page.evaluate(() => window.scrollTo(0, 0))
      await testInfo.attach(`invoice-draft-held-back-fixed-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

test.describe('Invoice draft price and quantity typed as written in Austria (AUT-3320)', () => {
  test.use({ locale: 'de-AT' })

  const lines = deSales.invoiceEditor.lineItemsTable

  /** Types over the old value key by key; `fill()` hides the fault. */
  async function typeOver(page: Page, selector: string, text: string) {
    const field = page.locator(selector)
    await field.click()
    await field.pressSequentially(text, { delay: 30 })
    return field
  }

  for (const row of [
    { selector: '#line-0-price', typed: '1.200', shown: '1.200,00', sent: { unitPrice: 1200 }, name: 'price-thousands' },
    { selector: '#line-0-price', typed: '1.200,50', shown: '1.200,50', sent: { unitPrice: 1200.5 }, name: 'price-thousands-cents' },
    { selector: '#line-0-quantity', typed: '1.500', shown: '1.500', sent: { quantity: 1500 }, name: 'quantity-thousands' },
  ]) {
    test(`WHEN ${row.typed} is typed into ${row.selector} THEN it is saved as written without a leading 0`, async ({ page }, testInfo) => {
      const { patches, problems } = await openDraft(page, 'de', 375)

      const field = await typeOver(page, row.selector, row.typed)
      await expect(field).toHaveValue(row.typed)
      await field.blur()

      await expect(field).toHaveValue(row.shown)
      await expect.poll(() => JSON.parse(patches.at(-1) ?? '{}').items?.[0]).toMatchObject(row.sent)
      expect(problems).toEqual([])
      await field.scrollIntoViewIfNeeded()
      await testInfo.attach(`invoice-draft-typed-${row.name}-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  for (const row of [
    { selector: '#line-0-price', typed: '-5', error: lines.errors.totalNegative, name: 'price-negative' },
    { selector: '#line-0-price', typed: '1e3', error: deSales.lineNumber.format, name: 'price-exponent' },
    { selector: '#line-0-quantity', typed: '-2', error: lines.errors.quantity, name: 'quantity-negative' },
  ]) {
    test(`WHEN ${row.typed} is typed into ${row.selector} THEN it is rejected visibly and nothing is saved`, async ({ page }, testInfo) => {
      const { patches, problems } = await openDraft(page, 'de', 375)

      const field = await typeOver(page, row.selector, row.typed)
      await field.blur()

      await expect(field).toHaveValue(row.typed === '-5' ? '-5,00' : row.typed)
      await expect(page.getByText(row.error)).toBeVisible()
      await expect(page.getByRole('button', { name: deSales.invoices.draft.finalize })).toBeDisabled()
      await page.waitForTimeout(1500)
      expect(patches).toEqual([])
      expect(problems).toEqual([])
      await page.getByText(row.error).scrollIntoViewIfNeeded()
      await testInfo.attach(`invoice-draft-rejected-${row.name}-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
