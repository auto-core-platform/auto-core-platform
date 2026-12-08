import { test, expect } from '@playwright/test'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'
import {
  assertCreditNotePdfViaApi,
  assertInvoicePdfViaApi,
  createAndFinalizeCreditNote,
  createSalesOrderViaApi,
  downloadFinalizedCreditNotePdf,
  downloadFinalizedInvoicePdf,
  finalizeSalesInvoiceFromOrder,
} from './invoice-and-credit-note.flow.support.ts'

test.describe.configure({ mode: 'serial' })

test.describe('Full-stack sales invoice and credit note flows', () => {
  let finalizedInvoiceNumber = ''
  let finalizedInvoiceId = ''

  test('flow 1: sales order → finalize invoice → PDF download', async ({ page, request }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const pdfGenerationRequests: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/pdf')) {
        pdfGenerationRequests.push(request.url())
      }
    })

    const order = await createSalesOrderViaApi(request, fixture)
    await gotoWithReadySession(page, '/dashboard')
    const finalized = await finalizeSalesInvoiceFromOrder(page, order)
    finalizedInvoiceNumber = finalized.invoiceNumber
    finalizedInvoiceId = finalized.invoiceId
    expect(pdfGenerationRequests).toEqual([])

    await downloadFinalizedInvoicePdf(page)
    expect(pdfGenerationRequests).toHaveLength(1)
    await assertInvoicePdfViaApi(request, fixture, finalized.invoiceId)
    await testInfo.attach('invoice-print-pdf-downloaded-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('flow 2: create and finalize a full credit note, then print PDF', async ({ page, request }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    expect(finalizedInvoiceId).toMatch(/^[0-9a-f-]{36}$/)
    await createAndFinalizeCreditNote(page, finalizedInvoiceId, finalizedInvoiceNumber)
    const creditNoteId = await downloadFinalizedCreditNotePdf(page)
    await assertCreditNotePdfViaApi(request, fixture, creditNoteId)
    await testInfo.attach('credit-note-print-pdf-downloaded-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
