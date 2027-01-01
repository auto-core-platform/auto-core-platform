import { test, expect } from '@playwright/test'
import { DE_FULLSTACK_FINANCE } from './de-copy.ts'
import { gotoWithReadySession } from './harness.ts'

// Pre-existing app-shell React warning, not part of this flow (same as online-booking-otp).
const KNOWN_SHELL_WARNING = 'Encountered a script tag while rendering React component'

test.describe('Full-stack vendor create without brand (AUT-1823)', () => {
  test('vendor without brand is created: 201, row, toast, no console or network errors', async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = []
    const failedResponses: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().startsWith(KNOWN_SHELL_WARNING)) consoleErrors.push(msg.text())
    })
    page.on('response', (res) => {
      if (res.url().includes('/api/') && res.status() >= 400) {
        failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
      }
    })

    const name = `Lackiererei ohne Marke ${Date.now()}`
    const accountNumber = `NB-${Date.now()}`
    await gotoWithReadySession(page, '/vendors')
    await expect(
      page.getByRole('heading', { level: 1, name: DE_FULLSTACK_FINANCE.vendorsTitle }),
    ).toBeVisible()

    await page.getByRole('button', { name: DE_FULLSTACK_FINANCE.vendorCreate, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: DE_FULLSTACK_FINANCE.vendorDialogTitle })
    await dialog.getByLabel('Name', { exact: true }).fill(name)
    await dialog.getByLabel('E-Mail', { exact: true }).fill('ohne-marke@example.com')
    await dialog.getByLabel('Kreditorennummer (Buchhaltung)', { exact: true }).fill(accountNumber)

    const created = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/vendors' && res.request().method() === 'POST',
    )
    await dialog.getByRole('button', { name: DE_FULLSTACK_FINANCE.vendorSave }).click()
    expect((await created).status()).toBe(201)

    // Toast first (it disappears after a few seconds), then the server-confirmed row.
    await expect(page.getByText(DE_FULLSTACK_FINANCE.vendorCreatedToast).first()).toBeVisible()
    await testInfo.attach('vendor-created-toast-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // The placeholder is dropped after the refetch; the new vendor may sort beyond page 1, so search for it.
    await page.getByPlaceholder(DE_FULLSTACK_FINANCE.vendorSearchPlaceholder).fill(name)

    // The pending placeholder hides the account number; the confirmed row shows it.
    const row = page.locator('[data-table-row="true"]', { hasText: name })
    await expect(row).toContainText(accountNumber)
    await expect(page.getByText(DE_FULLSTACK_FINANCE.vendorCreateFailed)).toHaveCount(0)
    await testInfo.attach('vendor-created-without-brand-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })
})
