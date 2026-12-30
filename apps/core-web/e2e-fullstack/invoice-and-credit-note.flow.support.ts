import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { scanA11y } from './a11y-checkpoint.ts'
import { DE_FULLSTACK_FINANCE, DE_FULLSTACK_SALES } from './de-copy.ts'
import { gotoWithReadySession } from './harness.ts'
import { RecordPagePOM } from '../e2e/pom/RecordPagePOM.ts'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import type { E2eFullstackFixture } from '../../core-api/test/e2e-fullstack/seed-fixture.ts'

export type SalesOrderDraft = {
  id: string
  order_number: string
}

export async function createSalesOrderViaApi(
  request: APIRequestContext,
  fixture: E2eFullstackFixture,
): Promise<SalesOrderDraft> {
  const apiBase = `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api`
  const authHeaders = { Authorization: `Bearer ${fixture.authToken}` }

  const orderResponse = await request.post(`${apiBase}/sales-orders`, {
    headers: authHeaders,
    data: {
      customer_id: fixture.customerId,
      items: [
        {
          catalog_item_id: fixture.catalogItemId,
          description: fixture.catalogName,
          quantity: 2,
          unit_price: 12,
          tax_rate: 20,
        },
      ],
    },
  })
  expect(orderResponse.ok()).toBeTruthy()
  const order = (await orderResponse.json()) as SalesOrderDraft

  const orderCheck = await request.get(`${apiBase}/sales-orders/${order.id}`, {
    headers: authHeaders,
  })
  expect(orderCheck.ok()).toBeTruthy()
  return order
}

export async function finalizeSalesInvoiceFromOrder(
  page: Page,
  order: SalesOrderDraft,
): Promise<{ invoiceNumber: string; invoiceId: string }> {
  const orderDetailResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/sales-orders/${order.id}`) &&
      response.request().method() === 'GET',
  )
  await page.goto(`/sales-orders/${order.id}`)
  const detailResponse = await orderDetailResponse
  expect(detailResponse.ok()).toBeTruthy()
  await expect(page.getByText(DE_FULLSTACK_SALES.orderNotFound)).not.toBeVisible()
  await expect(page.getByRole('heading', { name: order.order_number })).toBeVisible()
  await scanA11y(page, 'sales-order-detail')

  await page.getByRole('button', { name: DE_FULLSTACK_SALES.createInvoice }).click()
  const createInvoiceDialog = page.getByRole('alertdialog')
  await expect(createInvoiceDialog).toBeVisible()
  const createInvoicePost = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/sales-orders/${order.id}/create-invoice`) &&
      response.request().method() === 'POST',
    { timeout: 120_000 },
  )
  await createInvoiceDialog
    .getByRole('button', { name: DE_FULLSTACK_SALES.createInvoice, exact: true })
    .click()

  const createResponse = await createInvoicePost
  expect(createResponse.ok()).toBeTruthy()
  const createdInvoice = (await createResponse.json()) as { id: string }
  expect(createdInvoice.id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  )

  const editPath = `/sales/invoices/${createdInvoice.id}/edit`
  await expect(page.getByText(DE_FULLSTACK_SALES.invoiceDraftCreatedToast)).toBeVisible({
    timeout: 120_000,
  })
  await expect(async () => {
    expect(new URL(page.url()).pathname).toBe(editPath)
    await expect(
      page.getByRole('heading', { level: 1, name: /^RE-D-/ }),
    ).toBeVisible()
  }).toPass({ timeout: 120_000 })

  const draftPage = new RecordPagePOM(page)
  await draftPage.expectOffered('invoice.preview')
  await draftPage.expectOffered('invoice.discardDraft')
  const finalizeButton = await draftPage.step('invoice.finalize')
  await expect(finalizeButton).toBeVisible({ timeout: 60_000 })
  await expect(finalizeButton).toBeEnabled({ timeout: 120_000 })
  await scanA11y(page, 'sales-invoice-draft-edit')
  await finalizeButton.scrollIntoViewIfNeeded()
  await finalizeButton.click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: DE_FULLSTACK_SALES.finalizeDialogConfirm, exact: true })
    .click()

  await expect(page).toHaveURL(/\/sales\/invoices\/[0-9a-f-]+$/)
  const invoiceHeading = page.getByRole('heading', { level: 1, name: /^RE-(?!D-)/ })
  await expect(invoiceHeading).toBeVisible()
  await scanA11y(page, 'sales-invoice-detail')
  const invoiceNumber = (await invoiceHeading.textContent())?.trim() ?? ''
  const invoiceId = page.url().split('/').pop() ?? ''
  expect(invoiceNumber.length).toBeGreaterThan(0)
  expect(invoiceId.length).toBeGreaterThan(0)
  return { invoiceNumber, invoiceId }
}

export async function downloadFinalizedInvoicePdf(page: Page): Promise<void> {
  const downloadPromise = page.waitForEvent('download', { timeout: 90_000 })
  await new RecordPagePOM(page).run('invoice.downloadPdf')
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/^invoice_.*\.pdf$/)
  await expect(page.getByText(DE_FULLSTACK_SALES.pdfSuccess)).toBeVisible({
    timeout: 90_000,
  })
}

export async function assertInvoicePdfViaApi(
  request: APIRequestContext,
  fixture: E2eFullstackFixture,
  invoiceId: string,
): Promise<void> {
  const apiBase = `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api`
  const pdfResponse = await request.get(`${apiBase}/invoices/${invoiceId}/pdf`, {
    headers: {
      Authorization: `Bearer ${fixture.authToken}`,
      Accept: 'application/pdf',
    },
  })
  expect(pdfResponse.ok()).toBeTruthy()
  const pdfBody = await pdfResponse.body()
  expect(pdfBody.subarray(0, 5).toString('utf8')).toBe('%PDF-')
}

export async function downloadFinalizedCreditNotePdf(page: Page): Promise<string> {
  const creditNoteId = page.url().split('/').pop() ?? ''
  const downloadPromise = page.waitForEvent('download', { timeout: 90_000 })
  await page.getByRole('button', { name: DE_FULLSTACK_FINANCE.print, exact: true }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/^credit_note_.*\.pdf$/)
  await expect(page.getByText(DE_FULLSTACK_FINANCE.creditNotePdfSuccess)).toBeVisible({
    timeout: 90_000,
  })
  return creditNoteId
}

export async function assertCreditNotePdfViaApi(
  request: APIRequestContext,
  fixture: E2eFullstackFixture,
  creditNoteId: string,
): Promise<void> {
  const apiBase = `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api`
  const pdfResponse = await request.get(`${apiBase}/credit-notes/${creditNoteId}/pdf`, {
    headers: {
      Authorization: `Bearer ${fixture.authToken}`,
      Accept: 'application/pdf',
    },
  })
  expect(pdfResponse.ok()).toBeTruthy()
  expect((await pdfResponse.body()).subarray(0, 5).toString('utf8')).toBe('%PDF-')
}

export async function createAndFinalizeCreditNote(
  page: Page,
  invoiceId: string,
  invoiceNumber: string,
): Promise<void> {
  await gotoWithReadySession(page, `/sales/invoices/${invoiceId}`)
  await expect(page.getByRole('heading', { name: invoiceNumber })).toBeVisible()

  await new RecordPagePOM(page).run('invoice.createCreditNote')
  await page
    .getByPlaceholder(DE_FULLSTACK_FINANCE.creditReasonPlaceholder)
    .fill('E2E fullstack commercial correction')
  await page.getByRole('button', { name: DE_FULLSTACK_FINANCE.createDraft }).click()

  await expect(page).toHaveURL(/\/finance\/credit-notes\/[0-9a-f-]+$/)
  await page.getByRole('button', { name: DE_FULLSTACK_FINANCE.finalizeAction }).click()
  await page.getByRole('button', { name: DE_FULLSTACK_FINANCE.finalizeCredit }).click()

  await expect(page.getByText(DE_FULLSTACK_FINANCE.finalizedToast)).toBeVisible()
  await expect(page.getByRole('button', { name: DE_FULLSTACK_FINANCE.print })).toBeVisible()
  await scanA11y(page, 'credit-note-detail')
}
