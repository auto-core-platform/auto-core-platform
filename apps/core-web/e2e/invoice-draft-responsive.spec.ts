import { expect, test } from './fixtures/test'
import { expectNoPageScroll } from './utils/phone-layout'
import { AutoCorePage } from './pom/AutoCorePage'
import { openInvoiceDraft } from './utils/invoice-draft'
import { createMockInvoiceDraft } from './utils/mock-factories'

/** AUT-1606: the invoice draft editor fits tablet and phone widths without horizontal scroll. */
test.describe('Invoice draft layout (AUT-1606)', () => {
  for (const [width, height] of [[768, 1024], [390, 844]] as const) {
    test(`WHEN the draft opens at ${width}px (de) THEN nothing overflows, every field is at least 64x44 and finalize is reachable`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const { copy, problems } = await openInvoiceDraft(page, 'de')
      const lines = copy.invoiceEditor.lineItemsTable

      await expect(page.getByRole('row')).toHaveCount(2)
      for (const index of [0, 1]) {
        for (const suffix of ['description', 'quantity', 'price', 'tax']) {
          const field = page.locator(`#line-${index}-${suffix}`)
          await expect(field).toBeVisible()
          const box = (await field.boundingBox())!
          expect(box.width, `${suffix} ${index} width`).toBeGreaterThanOrEqual(64)
          expect(box.height, `${suffix} ${index} height`).toBeGreaterThanOrEqual(44)
        }
      }
      await expect(page.getByLabel(lines.price, { exact: true }).first()).toHaveValue('50,50')
      await expect(page.getByLabel(lines.tax, { exact: true }).first()).toHaveValue('20')
      await expect(page.getByText(/€\s101,00/).first()).toBeVisible()
      await expect(page.getByText('€101.00')).toHaveCount(0)
      const finalize = page.getByRole('button', { name: copy.invoices.draft.finalize })
      await expect(finalize).toBeVisible()
      const finalizeBox = (await finalize.boundingBox())!
      expect(finalizeBox.x + finalizeBox.width).toBeLessThanOrEqual(width)
      if (width < 600) expect(finalizeBox.height).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      expect(problems).toEqual([])
      await testInfo.attach(`invoice-draft-lines-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('WHEN the draft opens on desktop THEN the lines stay a table with column headers', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { copy, problems } = await openInvoiceDraft(page, 'de')
    const lines = copy.invoiceEditor.lineItemsTable

    for (const name of [lines.description, lines.qty, lines.price, lines.tax, lines.discount, lines.total]) {
      await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible()
    }
    await expectNoPageScroll(page)
    expect(problems).toEqual([])
    await testInfo.attach('invoice-draft-lines-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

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

    await lineDiscount.fill('10')
    await expect(page.getByText(/€\s90,90/).first()).toBeVisible()
    await lineDiscount.fill('5')
    await expect(page.getByText(/€\s95,95/).first()).toBeVisible()
    const invoiceDiscount = page.getByRole('textbox', { name: copy.invoiceEditor.globalDiscount.label })
    await invoiceDiscount.fill('10')

    await expect(page.getByTestId('invoice-discount-amount')).toContainText('17,6')
    await expect(page.getByText(/€\s190,02/)).toBeVisible()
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
