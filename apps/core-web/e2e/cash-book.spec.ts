import type { Page } from '@playwright/test'
import { expect, test } from './fixtures/test'
import rolePermissions from '../src/access/role-permissions.generated.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'

/** AUT-4490: the cash book and its dialogs on a phone. */
const book = {
  usesRegister: true,
  country: 'DE',
  privateAllowed: true,
  smallExpenseLimit: 100,
  registers: [{ id: 'reg-1', name: 'Theke', testEnvironment: false, expectedCash: '420.00' }],
  registerId: 'reg-1',
  safeBalance: '200.00',
  entries: [
    {
      id: 'mov-2',
      number: 2,
      createdAt: '2026-09-21T11:00:00.000Z',
      state: 'SIGNED',
      kind: 'TRANSIT',
      counterparty: 'SAFE',
      cash: '-3000.00',
      card: '0.00',
      reference: null,
      reason: null,
      isCorrection: false,
      corrected: false,
      correctable: true,
      hasReceipt: true,
      hasVoucher: false,
    },
    {
      id: 'mov-1',
      number: 1,
      createdAt: '2026-09-21T09:00:00.000Z',
      state: 'SIGNED',
      kind: 'OLD_PAYMENT',
      counterparty: null,
      cash: '250.00',
      card: '0.00',
      reference: 'ALT-2024-000123456',
      reason: null,
      isCorrection: false,
      corrected: false,
      correctable: true,
      hasReceipt: true,
      hasVoucher: false,
    },
  ],
  safeEntries: [
    { id: 'safe-1', kind: 'FROM_TILL', amount: '3000.00', note: null, userName: 'Erika Beispiel', createdAt: '2026-09-21T11:00:00.000Z' },
  ],
}

async function openCashBook(page: Page) {
  const json = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript((permissions) => {
    window.localStorage.setItem('e2e-active-role', 'ADMIN')
    window.localStorage.setItem('e2e-permissions-override', JSON.stringify(permissions))
  }, rolePermissions.ADMIN)
  await json('/api/auth/session', {
    userId: 'user-1',
    email: 'user@example.com',
    tenantId: 'tenant-1',
    activeRole: 'ADMIN',
    activeSiteId: 'e2e-site-id',
    defaultLocale: 'de',
    preferredLocale: null,
    customFieldsEnabled: false,
    memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ADMIN' }],
  })
  await mockScopeContextHandshake(page)
  await json('/api/me/sites', [])
  await json('/api/saved-views', [])
  await json('/api/sites/e2e-site-id/cash-book', book)
  await json('/api/sites/e2e-site-id/cash-registers/reg-1/approvals', { data: [], nextCursor: null })

  await page.goto('/finance/cash-book')
}

test('WHEN the cash book is opened on a phone THEN balances, movements and every dialog fit', async ({ page }, testInfo) => {
  await openCashBook(page)
  await expect(page.getByRole('heading', { name: 'Kassenbuch' })).toBeVisible()
  await expect(page.getByText('ALT-2024-000123456')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await testInfo.attach('aut-4490-cash-book-de-375', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })

  const dialogs = [
    { action: 'Ausgabe erfassen', name: 'aut-4490-cash-book-expense-de-375' },
    { action: 'Alte Rechnung kassieren', name: 'aut-4490-cash-book-old-payment-de-375' },
    { action: 'Alte Rechnung auszahlen', name: 'aut-4490-cash-book-old-payout-de-375' },
    { action: 'Safe zählen', name: 'aut-4490-cash-book-safe-count-de-375' },
  ]
  for (const { action, name } of dialogs) {
    await page.getByRole('button', { name: action }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect.poll(() => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
})
