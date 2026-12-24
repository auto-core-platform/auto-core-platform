import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { seedBankReconciliationScenario } from './bank-reconciliation.flow.support.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { apiBase, authHeaders, createCompletedWorkshopOrder } from './workshop-checkout-invoice.flow.support.ts'

/** AUT-2663: a second session changes finance data through the API; the open page of session A updates without a reload. */
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const

/** Unit price that few invoices reach, so `minOutstanding` keeps the list short and the row on page 1. */
const UNIQUE_UNIT_PRICE = 7777

/**
 * Both lists are ADR-0035 infinite lists: a realtime event marks the open list outdated and offers "Liste aktualisieren"
 * (the rows stay locked until the user takes it). The offer appearing without a reload is the live update.
 */
async function takeLiveRefresh(page: Page, assertion: () => Promise<void>) {
  const refresh = page.getByRole('button', { name: deCommon.dataTable.refreshList })
  await expect(refresh).toBeVisible({ timeout: 20_000 })
  // One write emits several events and other sessions share the tenant: the offer can return after a click, so take it
  // again until the list shows the new state.
  await expect(async () => {
    if (await refresh.isVisible()) await refresh.click()
    await assertion()
  }).toPass({ timeout: 20_000 })
}

/** The open list as the page reads it (partial matches included): is the seeded transaction in it? */
async function isListed(
  request: APIRequestContext,
  scenario: { apiBase: string; headers: { Authorization: string }; transactionId: string },
) {
  const res = await request.get(`${scenario.apiBase}/bank-reconciliation/transactions?status=UNMATCHED&includePartial=true&limit=50`, {
    headers: scenario.headers,
  })
  const body = (await res.json()) as { data: Array<{ id: string }> }
  return body.data.some((item) => item.id === scenario.transactionId)
}

/** The tenant name in the shell is hidden at 375 px, so readiness is the session response, then the page content. */
async function gotoSession(page: Page, path: string) {
  const authMe = page.waitForResponse((response) => response.url().includes('/api/auth/me') && response.request().method() === 'GET')
  await page.goto(path)
  expect((await authMe).ok()).toBeTruthy()
}

async function issueInvoice(request: APIRequestContext, fixture: ReturnType<typeof loadE2eFullstackFixture>) {
  const headers = authHeaders(fixture)
  const order = await createCompletedWorkshopOrder(request, fixture, { unitPrice: UNIQUE_UNIT_PRICE })
  const draft = await request.post(`${apiBase()}/invoices/drafts`, { headers, data: { workshopOrderId: order.id } })
  expect(draft.ok(), await draft.text()).toBeTruthy()
  const { id } = (await draft.json()) as { id: string }
  const issued = await request.patch(`${apiBase()}/invoices/${id}/issue`, { headers })
  expect(issued.ok(), await issued.text()).toBeTruthy()
  return (await issued.json()) as { id: string; invoice_number: string; date: string }
}

/** Session B: a full credit note on the invoice, created and finalized through the API. */
async function finalizeFullCreditNote(
  request: APIRequestContext,
  fixture: ReturnType<typeof loadE2eFullstackFixture>,
  invoice: { id: string; date: string },
) {
  const headers = authHeaders(fixture)
  const created = await request.post(`${apiBase()}/invoices/${invoice.id}/credit-notes`, {
    headers,
    data: { date: invoice.date.slice(0, 10), reason: 'E2E realtime AUT-2663', mode: 'FULL' },
  })
  expect(created.ok(), await created.text()).toBeTruthy()
  const draft = (await created.json()) as { id: string; version: number }
  const finalized = await request.post(`${apiBase()}/credit-notes/${draft.id}/finalize`, {
    headers,
    data: { expectedVersion: draft.version, idempotencyKey: randomUUID() },
  })
  expect(finalized.ok(), await finalized.text()).toBeTruthy()
}

test.describe('Open items and bank reconciliation update live (AUT-2663)', () => {
  for (const viewport of VIEWPORTS) {
    test(`open items drop an invoice when session B finalizes its credit note, no reload (${viewport.name} px)`, async ({
      browser,
      request,
    }, testInfo) => {
      const fixture = loadE2eFullstackFixture()
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
      const pageA = await context.newPage()
      try {
        const invoice = await issueInvoice(request, fixture)
        // Stays open, so that the list still has a row for the screenshot whatever specs ran before.
        const remaining = await issueInvoice(request, fixture)
        await gotoSession(pageA, '/finance/receivables?minOutstanding=9000')
        await expect(pageA.getByText(invoice.invoice_number).first()).toBeVisible()
        const total = pageA.getByTestId('receivables-total-outstanding')
        const totalBefore = (await total.textContent())?.trim() ?? ''
        expect(totalBefore).not.toBe('')
        await pageA.evaluate(() => {
          ;(window as unknown as { __noReload?: boolean }).__noReload = true
        })

        await finalizeFullCreditNote(request, fixture, invoice)

        await takeLiveRefresh(pageA, () => expect(pageA.getByText(invoice.invoice_number)).toHaveCount(0, { timeout: 2_000 }))
        expect(await pageA.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
        // The header figures reload with their own window: they must drop the credited invoice too, and the image must
        // show the list (below the fold at 375 px), not only the header.
        await expect(total).not.toHaveText(totalBefore, { timeout: 20_000 })
        const remainingRow = pageA.getByText(remaining.invoice_number).first()
        await expect(remainingRow).toBeVisible()
        await remainingRow.scrollIntoViewIfNeeded()
        await testInfo.attach(`receivables-credit-note-live-de-${viewport.name}`, {
          body: await pageA.screenshot(),
          contentType: 'image/png',
        })
      } finally {
        await context.close()
      }
    })

    test(`bank reconciliation follows a match and its undo by session B, no reload (${viewport.name} px)`, async ({
      browser,
      request,
    }, testInfo) => {
      const fixture = loadE2eFullstackFixture()
      const scenario = await seedBankReconciliationScenario(request, fixture)
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
      const pageA = await context.newPage()
      try {
        await gotoSession(pageA, '/finance/bank-reconciliation')
        const row = pageA.locator(`[role="option"][data-row-id="${scenario.transactionId}"]`)
        await expect(row).toBeVisible()
        await pageA.evaluate(() => {
          ;(window as unknown as { __noReload?: boolean }).__noReload = true
        })

        const listRes = await request.get(`${scenario.apiBase}/bank-reconciliation/transactions?status=UNMATCHED`, {
          headers: scenario.headers,
        })
        const list = (await listRes.json()) as { data: Array<{ id: string; version: number }> }
        const version = list.data.find((item) => item.id === scenario.transactionId)?.version
        expect(version).toBeGreaterThan(0)
        const confirm = await request.post(
          `${scenario.apiBase}/bank-reconciliation/transactions/${scenario.transactionId}/confirm`,
          {
            headers: scenario.headers,
            data: { expectedVersion: version, invoiceId: scenario.invoiceId, source: 'MANUAL' },
          },
        )
        expect(confirm.ok(), await confirm.text()).toBeTruthy()
        const confirmed = (await confirm.json()) as { version: number }

        await expect.poll(() => isListed(request, scenario), { message: 'the matched transaction leaves the open list' }).toBe(false)
        await takeLiveRefresh(pageA, () => expect(row).toHaveCount(0, { timeout: 2_000 }))
        await testInfo.attach(`bank-reconciliation-matched-live-de-${viewport.name}`, {
          body: await pageA.screenshot(),
          contentType: 'image/png',
        })

        const undo = await request.post(
          `${scenario.apiBase}/bank-reconciliation/transactions/${scenario.transactionId}/undo`,
          { headers: scenario.headers, data: { expectedVersion: confirmed.version } },
        )
        expect(undo.ok(), await undo.text()).toBeTruthy()

        await expect.poll(() => isListed(request, scenario), { message: 'the undone transaction is open again' }).toBe(true)
        await takeLiveRefresh(pageA, () => expect(row).toBeVisible({ timeout: 2_000 }))
        expect(await pageA.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
        await testInfo.attach(`bank-reconciliation-undone-live-de-${viewport.name}`, {
          body: await pageA.screenshot(),
          contentType: 'image/png',
        })
        await expect(pageA.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
      } finally {
        await context.close()
      }
    })
  }
})
