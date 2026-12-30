import { expect, test } from '@playwright/test'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { heightOf } from './utils/height-of'
import { draftTitlePattern, openInvoiceDraft } from './utils/invoice-draft'
import { createMockInvoiceDraft } from './utils/mock-factories'

/** AUT-1610: the draft header shows the draft number and links to the originating sales order. */
for (const locale of ['de', 'en'] as const) {
  test(`WHEN a draft is opened (${locale}, 375px) THEN the title shows the draft number, the facts link to the order and the tab names the draft`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const draft = createMockInvoiceDraft({ id: 'inv-draft-1610', draft_number: 'RE-D-14' })

    const { copy, problems } = await openInvoiceDraft(page, locale, draft, undefined, 'SO-2026-3')

    await expect(page.getByRole('heading', { name: draftTitlePattern('RE-D-14') })).toBeVisible()
    const recordPage = new RecordPagePOM(page)
    await recordPage.showAllFacts()
    const { facts } = recordPage
    await expect(facts.getByRole('term').filter({ hasText: copy.invoices.detail.order })).toBeVisible()
    const link = facts.getByRole('link', { name: 'SO-2026-3', exact: true })
    await expect(link).toHaveAttribute('href', `/sales-orders/${draft.sales_order_id}`)
    await expect.poll(heightOf(link)).toBeGreaterThanOrEqual(44)
    await expect(page).toHaveTitle(/RE-D-14/)
    expect(problems).toEqual([])
    await testInfo.attach(`invoice-draft-header-number-order-link-${locale}-375`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
