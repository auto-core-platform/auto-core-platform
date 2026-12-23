import { expect, test } from '@playwright/test'
import { expectNoPageScroll } from './utils/phone-layout'
import { draftTitlePattern, openInvoiceDraft } from './utils/invoice-draft'
import { createMockInvoiceDraft } from './utils/mock-factories'
import { trackRequests } from './utils/settled-requests'

/** AUT-1606: the invoice draft editor fits tablet and phone widths without horizontal scroll. */
test.describe('Invoice draft layout (AUT-1606)', () => {
  test('WHEN the draft opens at 768px and 390px (de) THEN nothing overflows, every field is at least 64x44 and finalize is reachable', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    const requestsSettled = trackRequests(page)
    const { copy, problems } = await openInvoiceDraft(page, 'de')
    const lines = copy.invoiceEditor.lineItemsTable

    for (const [locale, width, height] of [['de', 768, 1024], ['de', 390, 844]] as const) {
      await test.step(`AUT-1606 draft lines at ${width}px (${locale}): no overflow, fields 64x44, finalize reachable`, async () => {
        await page.setViewportSize({ width, height })
        if (width !== 768) {
          // Fresh layout at the new width: reload the idle draft.
          await requestsSettled()
          await page.reload()
          await expect(page.getByRole('heading', { name: draftTitlePattern(copy) })).toBeVisible()
        }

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
        await testInfo.attach(`invoice-draft-lines-${locale}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      })
    }
  })

  test('WHEN the draft opens on desktop THEN the lines stay a table with column headers', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { copy, problems } = await openInvoiceDraft(page, 'de')
    const lines = copy.invoiceEditor.lineItemsTable

    for (const name of [lines.description, lines.qty, lines.price, lines.tax, lines.total]) {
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
