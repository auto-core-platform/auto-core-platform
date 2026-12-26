import { expect, test } from '@playwright/test'
import { openInvoiceDraft } from './utils/invoice-draft'
import { createMockInvoiceDraft } from './utils/mock-factories'
import { mockPartPrices } from './utils/mock-part-prices'

test.beforeEach(({ page }) => mockPartPrices(page))

/** AUT-1612: the part search shows a formatted net price, flags stock 0 and resets an invalid quantity. */
const draft = createMockInvoiceDraft({
  id: 'inv-draft-1612',
  items: [{ id: 'line-1', description: 'Altes Teil', quantity: '-2', unit_price: '10', tax_rate: '20', line_total: '-20' }],
})

const inventory = {
  data: [
    { id: 'p1', name: 'Ölfilter Volvo', sku: 'OF-1001-VOL', price: 61, quantity_available: 1 },
    { id: 'p2', name: 'Ölfilter Porsche', sku: 'OF-1019-POR', price: 79, quantity_available: 0 },
  ],
  meta: { total: 2, page: 1, limit: 10, pageCount: 1 },
}

async function openPartSearch(page: Parameters<typeof openInvoiceDraft>[0], invoice = draft) {
  await page.setViewportSize({ width: 375, height: 812 })
  const { copy, problems } = await openInvoiceDraft(page, 'de', invoice, inventory)
  await page.getByRole('button', { name: copy.invoiceEditor.lineItemsTable.searchPartAria.replace('{{index}}', '1') }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  return { copy, problems }
}

test.describe('Invoice draft part search (AUT-1612)', () => {
  test('WHEN the part search opens at 375px THEN prices read "€ 79,00 netto" and stock 0 is flagged', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    const { copy, problems } = await openPartSearch(page)
    const dialog = page.getByRole('dialog')

    await expect(dialog.getByText(/OF-1019-POR · Bestand: 0 · .*79,00.* netto/)).toBeVisible()
    await expect(dialog.getByText(/OF-1001-VOL · Bestand: 1 · .*61,00.* netto/)).toBeVisible()
    await expect(dialog.getByText(copy.invoiceEditor.partSearch.outOfStock)).toHaveCount(1)
    expect(problems).toEqual([])
    await testInfo.attach('part-search-net-price-stock-zero-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a part is picked on a line with quantity -2 THEN the quantity is 1', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    const { copy, problems } = await openPartSearch(page)

    await page.getByRole('dialog').getByText('Ölfilter Porsche').click()

    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByLabel(copy.invoiceEditor.lineItemsTable.qty, { exact: true })).toHaveValue('1')
    expect(problems).toEqual([])
    await testInfo.attach('part-search-quantity-reset-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a part is picked on a German draft THEN the line gets 19% VAT (AUT-4343)', async ({ page }, testInfo) => {
    const german = { ...draft, allowed_tax_rates: [19, 7, 0], items: [{ ...draft.items[0], quantity: '1', tax_rate: '7', line_total: '10' }] }
    const { copy, problems } = await openPartSearch(page, german)

    await page.getByRole('dialog').getByText('Ölfilter Porsche').click()

    await expect(page.getByRole('dialog')).toBeHidden()
    const rate = page.getByLabel(copy.invoiceEditor.lineItemsTable.tax, { exact: true })
    await expect(rate).toContainText('19')
    expect(problems).toEqual([])
    await rate.evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await testInfo.attach('aut-4343-part-search-german-rate-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
