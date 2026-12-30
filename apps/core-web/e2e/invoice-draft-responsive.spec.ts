import { expect, test, type Page } from './fixtures/test'
import { controlsOutsideTheirCard, controlsShorterThan44, expectNoPageScroll, expectWorkStartsHigh, pageOverflow } from './utils/phone-layout'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { heightOf } from './utils/height-of'
import { openDraftFields, openInvoiceDraft, openLineMenu } from './utils/invoice-draft'
import { createMockInvoiceDraft } from './utils/mock-factories'
import { expectReasonUnderButton } from './utils/reason-under-button'
import { settledBoxes } from './utils/settled-boxes'
import { expectBarButtonHeight } from './utils/bar-button'

const COMPANY = 'Autohandel und Fahrzeugtechnik Mustermann-Beispielhuber GmbH'
const base = createMockInvoiceDraft({ id: 'inv-draft-page' })
/** A company with a long name; supplied today, so that no date is unusual. */
const longNameDraft = {
  ...base,
  date: new Date().toISOString(),
  customer: {
    ...base.customer,
    type: 'COMPANY',
    company_name: COMPANY,
    vat_id: 'ATU12345678',
    address_street: 'Beispielstraße 12',
    address_zip: '1010',
    address_city: 'Wien',
    address_country: 'AT',
  },
}

async function openPage(page: Page, { width, height, dark = false }: { width: number; height: number; dark?: boolean }) {
  await page.setViewportSize({ width, height })
  await page.addInitScript((theme) => window.localStorage.setItem('acp-theme', theme), dark ? 'dark' : 'light')
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${longNameDraft.id}/tax-case`), (route) =>
    route.fulfill({ json: { taxCase: 'DOMESTIC', suggestion: 'DOMESTIC', options: [{ taxCase: 'DOMESTIC', missing: [] }] } }),
  )
  const opened = await openInvoiceDraft(page, 'de', longNameDraft, undefined, 'SO-2026-3')
  await expect(page.locator('html')).toHaveClass(dark ? /\bdark\b/ : /^(?!.*\bdark\b)/)
  return { ...opened, recordPage: new RecordPagePOM(page) }
}

const picture = async (page: Page) => ({ body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

/** AUT-4759: the draft on the page kit, with a customer name that needs a second row. */
test.describe('Invoice draft page (AUT-4759)', () => {
  for (const { width, height, dark } of [
    { width: 1440, height: 900, dark: false },
    { width: 1440, height: 900, dark: true },
    { width: 768, height: 1024, dark: false },
  ]) {
    const look = `${dark ? 'dark-' : ''}de-${width}`
    test(`WHEN the draft opens (${look}) THEN nothing overflows and preview stands beside the main button in the same height`, async ({ page }, testInfo) => {
      const { copy, problems, recordPage } = await openPage(page, { width, height, dark })
      await expect(recordPage.facts).toContainText(COMPANY)
      await expect(page.getByTestId('document-total-net')).toContainText(/€\s181,00/)
      await expect(page.getByTestId('document-total-tax-20')).toContainText(/€\s36,20/)
      await expect(page.getByTestId('document-total-gross')).toContainText(/€\s217,20/)

      const preview = await recordPage.step('invoice.preview')
      const issue = await recordPage.step('invoice.finalize')
      await expect(preview).toHaveText(copy.invoices.detail.preview)
      await expect(issue).toHaveText(copy.invoices.draft.finalize)
      await expect(issue).toBeInViewport({ ratio: 1 })
      const boxes = await settledBoxes(page, { preview, issue })
      expect(Math.abs(boxes.preview.height - boxes.issue.height)).toBeLessThanOrEqual(0.5)
      await expectBarButtonHeight(issue)
      expect(Math.abs(boxes.preview.y - boxes.issue.y)).toBeLessThanOrEqual(0.5)
      expect(boxes.preview.x + boxes.preview.width).toBeLessThanOrEqual(boxes.issue.x)
      expect(boxes.issue.x + boxes.issue.width).toBeLessThanOrEqual(width)
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`invoice-draft-page-${look}`, await picture(page))
    })
  }

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true })

    for (const dark of [false, true]) {
      const look = `${dark ? 'dark-' : ''}de-390`
      test(`WHEN the draft opens on a phone (${look}) THEN the lines start high and everything to tap is at least 44px high`, async ({ page }, testInfo) => {
        const { copy, problems, recordPage } = await openPage(page, { width: 390, height: 844, dark })
        await expect(recordPage.facts).toContainText(COMPANY)
        await expectWorkStartsHigh(page, page.locator('#line-0-description'))
        await expectNoPageScroll(page)
        await testInfo.attach(`invoice-draft-page-${look}`, await picture(page))

        // No room for two buttons in the bar: preview stands in "⋯".
        const issue = recordPage.mainAction
        await expect(issue).toHaveAttribute('data-action-id', 'invoice.finalize')
        await expectBarButtonHeight(issue)
        await expect(issue).toBeInViewport({ ratio: 1 })
        const preview = await recordPage.step('invoice.preview')
        await expect(preview).toHaveRole('menuitem')
        await expect.poll(heightOf(preview)).toBeGreaterThanOrEqual(44)
        await recordPage.close()
        const lineMenu = await openLineMenu(page, copy, 1)
        await expect.poll(heightOf(lineMenu.getByRole('menuitemradio').first())).toBeGreaterThanOrEqual(44)
        await expect.poll(heightOf(lineMenu.getByRole('menuitem'))).toBeGreaterThanOrEqual(44)
        await recordPage.close()
        expect(problems).toEqual([])
        await expect.poll(() => controlsShorterThan44(page.locator('main'))).toEqual([])
      })
    }
  })

  test('WHEN "Ändern" is used with the keyboard at 1440px THEN customer and the three dates stand in one row, and closing returns to it', async ({ page }, testInfo) => {
    const { copy, problems, recordPage } = await openPage(page, { width: 1440, height: 900 })
    const change = recordPage.facts.getByRole('button', { name: copy.invoices.draft.changeAria })
    await change.focus()
    await page.keyboard.press('Enter')
    const fields = page.getByTestId('invoice-draft-fields')
    const customer = fields.getByRole('combobox', { name: copy.invoices.draft.billTo })
    const [due, from, to] = (['dueDate', 'supplyDate', 'supplyDateTo'] as const).map((name) => fields.getByLabel(copy.invoices.draft[name], { exact: true }))
    const boxes = await settledBoxes(page, { customer, due, from, to })
    for (const box of [boxes.due, boxes.from, boxes.to]) expect(Math.abs(box.y - boxes.customer.y)).toBeLessThanOrEqual(2)
    await expectNoPageScroll(page)
    await testInfo.attach('invoice-draft-page-fields-de-1440', await picture(page))

    await recordPage.facts.getByRole('button', { name: copy.orders.detail.partiesClose, exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(fields).toHaveCount(0)
    await expect(change).toBeFocused()
    expect(problems).toEqual([])
  })

  test('WHEN customer and dates are changed at 390px THEN the fields fit and are at least 44px high', async ({ page }, testInfo) => {
    const { copy, problems } = await openPage(page, { width: 390, height: 844 })
    const fields = await openDraftFields(page, copy)
    await expect(fields.getByRole('combobox', { name: copy.invoices.draft.billTo })).toBeVisible()
    await expect.poll(() => controlsShorterThan44(fields)).toEqual([])
    await expect.poll(() => controlsShorterThan44(page.getByTestId('document-facts'))).toEqual([])
    // The field cuts the long name with "…"; in full it stands in the facts above.
    await expect(page.getByTestId('document-facts')).toContainText(COMPANY)
    expect(await controlsOutsideTheirCard(fields)).toEqual([])
    await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(problems).toEqual([])
    await fields.evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await testInfo.attach('invoice-draft-page-fields-de-390', await picture(page))
  })

  test('WHEN a quantity is 0 on a phone THEN the reason stands below the blocked main button and gross stays readable', async ({ page }, testInfo) => {
    const { copy, problems, recordPage } = await openPage(page, { width: 390, height: 844 })
    await page.locator('#line-0-quantity').fill('0')
    const issue = recordPage.mainAction
    await expectReasonUnderButton(issue, page.getByTestId('disabled-reason'), copy.invoices.draft.blockReason.quantity.replace('{{position}}', '1'))
    const gross = page.getByTestId('document-total-gross')
    const boxes = await settledBoxes(page, { gross, issue })
    expect(boxes.gross.x + boxes.gross.width).toBeLessThanOrEqual(boxes.issue.x)
    await expect(gross).toBeInViewport({ ratio: 1 })
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('invoice-draft-page-blocked-de-390', await picture(page))
  })
})

/** AUT-1606: the lines fit tablet and phone widths without horizontal scroll. */
test.describe('Invoice draft layout (AUT-1606)', () => {
  for (const [width, height] of [[768, 1024], [390, 844]] as const) {
    test(`WHEN the draft opens at ${width}px (de) THEN nothing overflows and every field of a line is at least 64x44`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const { problems } = await openInvoiceDraft(page, 'de')

      await expect(page.getByRole('row').filter({ has: page.getByRole('textbox') })).toHaveCount(2)
      for (const index of [0, 1]) {
        for (const suffix of ['description', 'quantity', 'price', 'discount']) {
          const field = page.locator(`#line-${index}-${suffix}`)
          await expect(async () => {
            const box = (await field.boundingBox())!
            expect(box.width, `${suffix} ${index} width`).toBeGreaterThanOrEqual(64)
            expect(Math.round(box.height), `${suffix} ${index} height`).toBeGreaterThanOrEqual(44)
          }).toPass({ timeout: 10_000 })
        }
      }
      const first = page.getByRole('row').filter({ has: page.locator('#line-0-price') })
      await expect(page.locator('#line-0-price')).toHaveValue('50,50')
      await expect(first.getByText('101,00', { exact: true })).toBeVisible()
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`invoice-draft-lines-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  for (const { rates, items, name } of [
    { rates: 'one VAT rate', items: base.items, name: 'invoice-draft-lines' },
    { rates: 'two VAT rates', items: [base.items[0], { ...base.items[1], tax_rate: '10' }], name: 'invoice-draft-lines-two-rates' },
  ]) {
    test(`WHEN a draft with ${rates} opens on desktop THEN the lines are a table with column headers, VAT only for different rates`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      const { copy, problems } = await openInvoiceDraft(page, 'de', createMockInvoiceDraft({ items }))
      const columns = copy.orders.create.columns

      for (const column of [columns.description, columns.qty, columns.price, columns.discount, columns.total]) {
        await expect(page.getByRole('columnheader', { name: column, exact: true })).toBeVisible()
      }
      await expect(page.getByRole('columnheader', { name: columns.tax, exact: true })).toHaveCount(items === base.items ? 0 : 1)
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`${name}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-1636: WHEN a draft line comes from a part THEN the name-only description shows the part number once underneath', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const { problems } = await openInvoiceDraft(
      page,
      'de',
      createMockInvoiceDraft({
        items: [{ id: 'line-1', sku: 'OF-1007-MAH', description: 'Ölfilter Mahle Modell 7', quantity: '1', unit_price: '67', tax_rate: '20', line_total: '67' }],
      }),
    )

    await expect(page.locator('#line-0-description')).toHaveValue('Ölfilter Mahle Modell 7')
    await expect(page.getByTestId('invoice-line-sku-0')).toHaveText('OF-1007-MAH')
    await expect(page.getByText('OF-1007-MAH', { exact: true })).toHaveCount(1)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('invoice-draft-line-sku-once-de-390', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('AUT-3341: WHEN a 10 % line discount is changed to 5 % and an invoice discount is set THEN the totals follow and nothing overflows at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const draft = createMockInvoiceDraft()
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${draft.id}`), (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draft) })
        : route.fallback(),
    )
    const { copy, problems } = await openInvoiceDraft(page, 'de', draft)
    const lineDiscount = page.getByLabel(copy.invoiceEditor.lineItemsTable.discountAria.replace('{{index}}', '1'))
    const firstLine = page.getByRole('row').filter({ has: lineDiscount })

    await lineDiscount.fill('10')
    await expect(firstLine.getByText('90,90', { exact: true })).toBeVisible()
    await lineDiscount.fill('5')
    await expect(firstLine.getByText('95,95', { exact: true })).toBeVisible()
    const invoiceDiscount = page.getByRole('textbox', { name: copy.invoiceEditor.globalDiscount.label })
    await invoiceDiscount.fill('10')

    await expect(page.getByTestId('invoice-discount-amount')).toContainText('17,6')
    const gross = page.getByTestId('document-total-gross')
    await expect(gross).toContainText(/€\s190,02/)
    await expect(gross).toBeInViewport({ ratio: 1 })
    for (const field of [lineDiscount, invoiceDiscount]) {
      await expect(async () => {
        const box = (await field.boundingBox())!
        expect(Math.round(box.height)).toBeGreaterThanOrEqual(44)
        expect(Math.round(box.width)).toBeGreaterThanOrEqual(44)
      }).toPass()
    }
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('invoice-draft-discounts-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN the draft has no lines at 390px THEN only the add button shows and nothing overflows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const { copy, problems } = await openInvoiceDraft(page, 'de', createMockInvoiceDraft({ items: [] }))

    await expect(page.getByRole('button', { name: copy.invoiceEditor.lineItemsTable.addLine })).toBeVisible()
    await expect(page.locator('#line-0-description')).toHaveCount(0)
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('invoice-draft-no-lines-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
