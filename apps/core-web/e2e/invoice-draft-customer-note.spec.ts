import { expect, test } from './fixtures/test'
import { heightOf } from './utils/height-of'
import { openInvoiceDraft } from './utils/invoice-draft'
import { createMockInvoiceDraft } from './utils/mock-factories'

/** AUT-2541: the customer-visible remark is its own field, empty by default and separate from the internal note. */
for (const [locale, width] of [['de', 375], ['en', 375], ['de', 1280]] as const) {
  test(`WHEN a draft is opened (${locale}, ${width}px) THEN the empty customer remark and the internal note are separate, tappable fields`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const draft = createMockInvoiceDraft({ id: 'inv-draft-2541', notes: null, internal_notes: 'INTERNAL-ONLY-kulanz' })

    const { copy, problems } = await openInvoiceDraft(page, locale, draft)

    const remark = page.getByRole('button', { name: copy.invoices.draft.customerNoteEmpty })
    await expect(remark).toBeVisible()
    await expect(page.getByText(copy.invoices.draft.customerNote, { exact: true })).toBeVisible()
    await expect(page.getByText('INTERNAL-ONLY-kulanz')).toBeVisible()
    if (width === 375) await expect.poll(heightOf(remark)).toBeGreaterThanOrEqual(44)
    await remark.scrollIntoViewIfNeeded()
    expect(problems).toEqual([])
    await testInfo.attach(`invoice-draft-customer-note-empty-${locale}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
