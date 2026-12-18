import { test, expect } from '@playwright/test'
import { scanA11y } from './a11y-checkpoint.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'
import { DE_FULLSTACK_WORKSHOP } from './de-copy.ts'
import {
  EN_CHECKOUT_SUMMARY,
  apiBase,
  authHeaders,
  createCheckoutDraftInvoice,
  createCompletedWorkshopOrder,
  issueCheckoutDraftInvoice,
  openWorkshopCheckout,
  readCheckoutSummaryAmount,
  switchToEnglishViaAccountMenu,
  EN_CHECKOUT,
} from './workshop-checkout-invoice.flow.support.ts'

test.describe.configure({ mode: 'serial' })

test.describe('Full-stack workshop checkout VAT (AUT-965)', () => {
  test('panel shows 20% USt and gross before issue (DE)', async ({ page, request }) => {
    const fixture = loadE2eFullstackFixture()
    const order = await createCompletedWorkshopOrder(request, fixture)
    await gotoWithReadySession(page, '/dashboard')
    await openWorkshopCheckout(page, order.id)

    const net = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.net,
    )
    const vat = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.vat,
    )
    const total = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.total,
    )

    expect(net).toMatch(/90,00/)
    expect(vat).toMatch(/18,00/)
    expect(total).toMatch(/108,00/)
    await scanA11y(page, 'workshop-checkout-panel')
  })

  test('issued invoice totals match the checkout panel (DE)', async ({ page, request }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const order = await createCompletedWorkshopOrder(request, fixture)
    await gotoWithReadySession(page, '/dashboard')
    await openWorkshopCheckout(page, order.id)

    const panelVatBefore = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.vat,
    )
    const panelTotalBefore = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.total,
    )
    expect(panelVatBefore).toMatch(/18,00/)
    expect(panelTotalBefore).toMatch(/108,00/)

    await createCheckoutDraftInvoice(page)

    const panelVatAfterDraft = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.vat,
    )
    const panelTotalAfterDraft = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.total,
    )
    expect(panelVatAfterDraft).toMatch(/18,00/)
    expect(panelTotalAfterDraft).toMatch(/108,00/)

    const issued = await issueCheckoutDraftInvoice(page, testInfo)

    expect(Number(issued.total_tax)).toBeCloseTo(18)
    expect(Number(issued.total_gross)).toBeCloseTo(108)
    expect(panelVatAfterDraft).toMatch(/18,00/)
    expect(panelTotalAfterDraft).toMatch(/108,00/)
  })

  test('375px viewport keeps USt and Gesamt visible and correct', async ({ page, request }) => {
    const fixture = loadE2eFullstackFixture()
    await page.setViewportSize({ width: 375, height: 812 })
    const order = await createCompletedWorkshopOrder(request, fixture)
    await page.goto(`/workshop/orders/${order.id}`)
    await page
      .getByRole('button', { name: DE_FULLSTACK_WORKSHOP.checkout.primaryAction, exact: true })
      .click()
    await expect(
      page.getByRole('heading', { level: 2, name: DE_FULLSTACK_WORKSHOP.checkout.title, exact: true }),
    ).toBeVisible()
    await page.locator('div.w-full.max-w-md.rounded-xl.border').scrollIntoViewIfNeeded()

    const vat = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.vat,
    )
    const total = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.total,
    )
    expect(vat).toMatch(/18,00/)
    expect(total).toMatch(/108,00/)
  })

  test('EN checkout labels show the same VAT and total amounts', async ({ page, request }) => {
    const fixture = loadE2eFullstackFixture()
    const order = await createCompletedWorkshopOrder(request, fixture)
    await gotoWithReadySession(page, '/dashboard')
    await switchToEnglishViaAccountMenu(page)
    await page.goto(`/workshop/orders/${order.id}`)
    await page
      .getByRole('button', { name: EN_CHECKOUT.primaryAction, exact: true })
      .click()
    await expect(
      page.getByRole('heading', { name: EN_CHECKOUT.title, exact: true }),
    ).toBeVisible()

    await expect(page.getByText(EN_CHECKOUT_SUMMARY.vat, { exact: true })).toBeVisible()
    const vat = await readCheckoutSummaryAmount(page, EN_CHECKOUT_SUMMARY.vat)
    const total = await readCheckoutSummaryAmount(page, EN_CHECKOUT_SUMMARY.total)
    expect(vat).toMatch(/18,00|18\.00/)
    expect(total).toMatch(/108,00|108\.00/)
  })

  test('sales PATCH refuses a workshop draft and checkout keeps VAT and total', async ({
    page,
    request,
  }) => {
    const fixture = loadE2eFullstackFixture()
    const order = await createCompletedWorkshopOrder(request, fixture, { unitPrice: 100 })
    const headers = authHeaders(fixture)

    const draftResponse = await request.post(`${apiBase()}/invoices/drafts`, {
      headers,
      data: { workshopOrderId: order.id },
    })
    expect(draftResponse.ok()).toBeTruthy()
    const draft = (await draftResponse.json()) as {
      id: string
      customer_id: string
      items: Array<{
        description: string
        quantity: string
        unit_price: string
        catalog_item_id: string | null
        workshop_task_line_item_id: string | null
      }>
    }

    const patchResponse = await request.patch(`${apiBase()}/sales/invoices/${draft.id}`, {
      headers,
      data: {
        customerId: draft.customer_id,
        items: draft.items.map((item) => ({
          description: item.description,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unit_price),
          taxRate: 0,
          ...(item.catalog_item_id ? { catalogItemId: item.catalog_item_id } : {}),
          ...(item.workshop_task_line_item_id
            ? { workshopTaskLineItemId: item.workshop_task_line_item_id }
            : {}),
        })),
      },
    })
    expect(patchResponse.status()).toBe(400)
    expect(await patchResponse.json()).toMatchObject({
      code: 'INVOICE_WORKSHOP_DRAFT_USE_WORKSHOP_FLOW',
    })

    await gotoWithReadySession(page, '/dashboard')
    await openWorkshopCheckout(page, order.id)

    const vat = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.vat,
    )
    const total = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.total,
    )
    expect(vat).toMatch(/20,00/)
    expect(total).toMatch(/120,00/)
  })

  test('multi-line workshop draft is refused on sales PATCH and keeps per-line VAT', async ({
    page,
    request,
  }) => {
    const fixture = loadE2eFullstackFixture()
    const order = await createCompletedWorkshopOrder(request, fixture, {
      lineItems: [
        {
          type: 'LABOR',
          itemNo: 'LAB-A',
          description: 'Labor taxable',
          qty: 1,
          unitPrice: 100,
        },
        {
          type: 'FEE',
          itemNo: 'FEE-B',
          description: 'Fee exempt',
          qty: 1,
          unitPrice: 10,
        },
      ],
    })
    const headers = authHeaders(fixture)

    const draftResponse = await request.post(`${apiBase()}/invoices/drafts`, {
      headers,
      data: { workshopOrderId: order.id },
    })
    expect(draftResponse.ok()).toBeTruthy()
    const draft = (await draftResponse.json()) as {
      id: string
      customer_id: string
      items: Array<{
        id: string
        description: string
        quantity: string
        unit_price: string
        tax_rate: number
        catalog_item_id: string | null
        workshop_task_line_item_id: string | null
      }>
    }
    expect(draft.items).toHaveLength(2)

    const byWorkshopId = new Map(
      draft.items.map((item) => [item.workshop_task_line_item_id, item] as const),
    )
    const exemptLine = [...byWorkshopId.values()].find((item) =>
      item.description.includes('exempt'),
    )
    const taxableLine = [...byWorkshopId.values()].find((item) =>
      item.description.includes('taxable'),
    )
    expect(exemptLine).toBeTruthy()
    expect(taxableLine).toBeTruthy()

    const patchItems = [
      {
        description: exemptLine!.description,
        quantity: Number(exemptLine!.quantity),
        unitPrice: Number(exemptLine!.unit_price),
        taxRate: 0,
        workshopTaskLineItemId: exemptLine!.workshop_task_line_item_id!,
      },
      {
        description: taxableLine!.description,
        quantity: Number(taxableLine!.quantity),
        unitPrice: Number(taxableLine!.unit_price),
        taxRate: 20,
        workshopTaskLineItemId: taxableLine!.workshop_task_line_item_id!,
      },
    ]

    const patchResponse = await request.patch(`${apiBase()}/sales/invoices/${draft.id}`, {
      headers,
      data: {
        customerId: draft.customer_id,
        items: patchItems,
      },
    })
    expect(patchResponse.status()).toBe(400)
    expect(await patchResponse.json()).toMatchObject({
      code: 'INVOICE_WORKSHOP_DRAFT_USE_WORKSHOP_FLOW',
    })

    await gotoWithReadySession(page, '/dashboard')
    await openWorkshopCheckout(page, order.id)

    const vat = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.vat,
    )
    const total = await readCheckoutSummaryAmount(
      page,
      DE_FULLSTACK_WORKSHOP.checkoutSummary.total,
    )
    const expectedNet = draft.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unit_price),
      0,
    )
    const expectedVat = draft.items.reduce(
      (sum, item) =>
        sum + (Number(item.quantity) * Number(item.unit_price) * item.tax_rate) / 100,
      0,
    )
    const de = (value: number) => value.toFixed(2).replace('.', ',')
    expect(vat).toContain(de(expectedVat))
    expect(total).toContain(de(expectedNet + expectedVat))
  })

})
