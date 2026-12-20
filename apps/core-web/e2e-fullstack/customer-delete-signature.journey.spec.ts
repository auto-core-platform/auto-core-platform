import { test, expect, type Page } from '@playwright/test'
import customersDe from '../../../locales/de/customers.json' with { type: 'json' }
import commonDe from '../../../locales/de/common.json' with { type: 'json' }
import errorsDe from '../../../locales/de/errors.json' with { type: 'json' }
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { E2E_FULLSTACK_DELETE_OPEN_LAST } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'

// Pre-existing app-shell React warning, not part of this flow (same as customer-phonetic-search).
const KNOWN_SHELL_WARNING = 'Encountered a script tag while rendering React component'

type Expected = { status: number; urlPart: string }

/**
 * Console errors and failed requests. Only the one response a case provokes on purpose is allowed, and the browser's
 * matching "Failed to load resource" console line for it (that line names no URL, so it is counted, not matched).
 */
function collectErrors(page: Page, expected?: Expected): () => string[] {
  const errors: string[] = []
  let expectedResponses = 0
  let expectedConsoleLines = 0
  page.on('console', (msg) => {
    if (msg.type() !== 'error' || msg.text().startsWith(KNOWN_SHELL_WARNING)) return
    if (expected && msg.text().includes(`status of ${expected.status}`)) {
      expectedConsoleLines += 1
      return
    }
    errors.push(`console: ${msg.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (res) => {
    if (!res.url().includes('/api/') || res.status() < 400) return
    if (expected && res.status() === expected.status && res.url().includes(expected.urlPart)) {
      expectedResponses += 1
      return
    }
    errors.push(`${res.request().method()} ${res.url()} ${res.status()}`)
  })
  return () =>
    expectedConsoleLines > expectedResponses
      ? [...errors, `console: ${expectedConsoleLines} ${expected?.status} lines for ${expectedResponses} expected responses`]
      : errors
}

async function deleteFromPeek(page: Page, customerId: string) {
  await gotoWithReadySession(page, `/customers?peek=${customerId}`)
  const sheet = page.getByTestId('entity-peek-sheet')
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: commonDe.peek.moreActions }).click()
  await page.getByRole('menuitem', { name: customersDe.list.delete }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: customersDe.list.delete, exact: true })
    .click()
}

test.describe('Full-stack customer delete with a privacy signature (AUT-2817)', () => {
  test('WHEN a customer with an open DSGVO request is deleted THEN the success toast shows and the customer is gone', async ({
    page,
    request,
  }, testInfo) => {
    // The peek sheet still shows the customer for a moment and re-reads it: that 404 is the proof of the delete.
    const fixture = loadE2eFullstackFixture()
    const errors = collectErrors(page, { status: 404, urlPart: `/api/customers/${fixture.deleteOpenCustomerId}` })
    await deleteFromPeek(page, fixture.deleteOpenCustomerId)

    const toast = page
      .locator('[data-sonner-toast][data-mounted="true"]')
      .filter({ hasText: customersDe.list.deleted })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    // The THEN state: the list has reloaded and the deleted customer is no longer in it.
    await expect(
      page.locator('[data-table-row="true"]', { hasText: `${E2E_FULLSTACK_DELETE_OPEN_LAST}` }),
    ).toHaveCount(0)
    await testInfo.attach('customer-delete-open-request-deleted-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    const after = await request.get(
      `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api/customers/${fixture.deleteOpenCustomerId}`,
      { headers: { Authorization: `Bearer ${fixture.authToken}` } },
    )
    expect(after.status()).toBe(404)
    expect(errors()).toEqual([])
  })

  test('WHEN a customer with signature proof is deleted THEN the German proof toast shows and the customer stays', async ({
    page,
  }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const errors = collectErrors(page, { status: 409, urlPart: `/api/customers/${fixture.deleteProofCustomerId}` })
    await deleteFromPeek(page, fixture.deleteProofCustomerId)

    const toast = page
      .locator('[data-sonner-toast][data-mounted="true"]')
      .filter({ hasText: errorsDe.codes.CUSTOMER_HAS_SIGNATURE_PROOF })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(toast).not.toContainText('PRISMA_P2003')
    await testInfo.attach('customer-delete-signature-proof-blocked-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors()).toEqual([])
  })
})
