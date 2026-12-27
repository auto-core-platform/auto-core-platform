import type { Page, TestInfo } from '@playwright/test'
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
      methodCorrectable: true,
      hasReceipt: true,
      hasVoucher: false,
    },
  ],
  entriesNextCursor: null,
  safeEntriesNextCursor: null,
  safeEntries: [
    { id: 'safe-1', kind: 'FROM_TILL', amount: '3000.00', note: null, userName: 'Erika Beispiel', createdAt: '2026-09-21T11:00:00.000Z' },
  ],
}

/** AUT-4491: what the count and the intermediate report are made against. */
const report = {
  periodStart: '2026-09-21T06:00:00.000Z',
  openingCash: '170.00',
  expectedCash: '420.00',
  terminalExpected: '500.00',
  totals: {
    cash: '250.00',
    card: '500.00',
    businessCases: [{ businessCase: 'FORDERUNGSAUFLOESUNG', amount: '750.00' }],
    users: [{ userId: 'user-1', name: 'Erika Beispiel', cash: '250.00', card: '500.00' }],
    unsignedCount: 1,
    movementCount: 3,
    cancelledCount: 0,
  },
  openPayments: [{ id: 'mov-3', number: 3, own: true, userName: 'Erika Beispiel', waiting: false }],
  countingBy: null,
  openDayBefore: null,
  differenceLimit: 20,
}

const closing = {
  id: 'closing-1',
  number: 12,
  periodStart: '2026-09-20T06:00:00.000Z',
  periodEnd: '2026-09-20T18:00:00.000Z',
  expectedCash: '200.00',
  countedCash: '170.00',
  difference: '-30.00',
  differenceNote: 'Wechselgeld',
  userName: 'Erika Beispiel',
  secondPerson: 'OPEN',
  terminalDifference: '-20.00',
  terminalOpen: true,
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
  const register = '/api/sites/e2e-site-id/cash-book/registers/reg-1'
  await json(`${register}/report`, report)
  await json(`${register}/count`, report)
  await json(`${register}/count/cancel`, {})
  await json(`${register}/closings`, { data: [closing] })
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
    { action: 'Ausgabe erfassen', state: 'expense' },
    { action: 'Alte Rechnung kassieren', state: 'old-payment' },
    { action: 'Alte Rechnung auszahlen', state: 'old-payout' },
    { action: 'Safe zählen', state: 'safe-count' },
  ]
  for (const { action, state } of dialogs) {
    await page.getByRole('button', { name: action }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect.poll(() => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await testInfo.attach(`aut-4490-cash-book-${state}-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
})

async function showDialog(page: Page, testInfo: TestInfo, action: string, shows: string, name: string) {
  await page.getByRole('button', { name: action }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(shows).first()).toBeVisible()
  await expect.poll(() => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click()
  await expect(dialog).toBeHidden()
}

test('WHEN a day is counted on a phone THEN the count fits and names the unfinished payment', async ({ page }, testInfo) => {
  await openCashBook(page)
  await showDialog(page, testInfo, 'Kasse abschließen', 'Offene Zahlungen', 'aut-4491-cash-count-de-375')
})

test('WHEN closings exist THEN the list and the terminal difference fit on a phone', async ({ page }, testInfo) => {
  await openCashBook(page)
  await expect(page.getByText('Abschluss Nr. 12')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await testInfo.attach('aut-4491-cash-closings-de-375', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })
  await showDialog(page, testInfo, 'Differenz klären', 'Erklärung', 'aut-4491-cash-terminal-de-375')
})

test('WHEN the report or a payment kind is opened on a phone THEN each dialog fits', async ({ page }, testInfo) => {
  await openCashBook(page)
  await showDialog(page, testInfo, 'Zwischenbericht', 'Ohne TSE-Signatur', 'aut-4491-cash-report-de-375')
  await showDialog(page, testInfo, 'Zahlart berichtigen', 'Richtige Zahlart', 'aut-4491-cash-payment-method-de-375')
})
