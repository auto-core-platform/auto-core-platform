import { expect, test, type Page } from '@playwright/test'
import { DE_FULLSTACK_GLOBAL_SEARCH } from './de-copy.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession, useApiBearerToken } from './harness.ts'
import {
  createAndFinalizeCreditNote,
  createSalesOrderViaApi,
  finalizeSalesInvoiceFromOrder,
} from './invoice-and-credit-note.flow.support.ts'

// Pre-existing app-shell React warning, not part of this flow (same as customer-phonetic-search).
const KNOWN_SHELL_WARNING = 'Encountered a script tag while rendering React component'

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().startsWith(KNOWN_SHELL_WARNING) && !msg.text().startsWith('Failed to load resource')) {
      errors.push(msg.text())
    }
  })
  page.on('response', (res) => {
    if (res.url().includes('/api/') && res.status() >= 400) errors.push(`${res.request().method()} ${res.url()} ${res.status()}`)
  })
  return errors
}

test.describe('Full-stack Strg+K for ACCOUNTING (AUT-2941)', () => {
  test('WHEN ACCOUNTING searches an invoice, a credit note and a customer on /finance/credit-notes THEN each is found without console or search errors', async ({
    page,
    request,
  }, testInfo) => {
    test.setTimeout(240_000)
    const fixture = loadE2eFullstackFixture()

    // Seed as the default (owner) session: invoice and credit note.
    const order = await createSalesOrderViaApi(request, fixture)
    await gotoWithReadySession(page, '/dashboard')
    const { invoiceNumber, invoiceId } = await finalizeSalesInvoiceFromOrder(page, order)
    await createAndFinalizeCreditNote(page, invoiceId, invoiceNumber)
    const creditNoteNumber = /GS-\d{4}-\d+/.exec(await page.locator('body').innerText())?.[0]
    expect(creditNoteNumber).toBeTruthy()

    // From here on the browser is the ACCOUNTING member.
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await useApiBearerToken(page, fixture.accountingAuthToken)
    const errors = collectErrors(page)
    await gotoWithReadySession(page, '/finance/credit-notes')

    const searches = [
      { name: 'invoice', query: invoiceNumber },
      { name: 'credit-note', query: creditNoteNumber! },
      { name: 'customer', query: fixture.customerLabel.split(' ').at(-1)! },
    ]
    for (const { name, query } of searches) {
      await page.keyboard.press('ControlOrMeta+k')
      const input = page.getByPlaceholder(DE_FULLSTACK_GLOBAL_SEARCH.placeholder)
      await expect(input).toBeVisible()
      await input.fill(query)
      await expect(page.getByRole('option').filter({ hasText: query }).first()).toBeVisible()
      await testInfo.attach(`palette-accounting-finds-${name}-de-1280`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.keyboard.press('Escape')
      await expect(input).toBeHidden()
    }
    expect(errors).toEqual([])
  })
})
