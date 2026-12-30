import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { DE_FINANCE } from './helpers/de-finance'
import { createMockCreditNote, createMockSalesOrder } from './utils/mock-factories'

/**
 * AUT-866: the shell decides from `GET /api/me/permissions`. The e2e session derives the set from the
 * role (or from `e2e-permissions-override`), the same sets the API returns for the legacy roles.
 */
const LAPTOP = { width: 1366, height: 768 }
const PHONE = { width: 375, height: 812 }
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function asRole(page: Page, role: string) {
  await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
}

async function withoutPermissions(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-permissions-override', '[]'))
}

/** Simulates a reconnect: the permission answer is refetched when the connection returns. */
async function reconnect(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
}

test.describe('AUT-866: permission driven shell', () => {
  test('a SALES member sees only the permitted navigation', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await asRole(page, 'SALES')
    // Tall enough that the whole sidebar, including the finance group, is in the picture.
    await page.setViewportSize({ width: 1366, height: 1500 })
    await page.goto('/dashboard')
    await expect(page.locator('#main-content').getByRole('heading', { level: 1 })).toBeVisible()

    const navigation = page.getByRole('navigation', { name: 'Hauptnavigation' })
    await expect(navigation.getByRole('link', { name: 'Kostenvoranschläge' })).toBeVisible()
    await expect(navigation.getByRole('link', { name: 'Gutschriften' })).toBeVisible()
    await expect(navigation.getByRole('link', { name: 'Exportbereitschaft' })).toHaveCount(0)
    await expect(navigation.getByRole('link', { name: 'Bankabgleich' })).toHaveCount(0)

    await testInfo.attach('permissions-sales-nav-de-1366', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a 403 refetches the permissions once and the stale record action disappears', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const creditNote = createMockCreditNote({ id: 'credit-note-403', originalInvoiceId: 'invoice-403', status: 'DRAFT' })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${creditNote.id}`), (route) => route.fulfill(json(creditNote)))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${creditNote.id}/void`), (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ statusCode: 403, message: 'Forbidden' }) }),
    )
    await page.setViewportSize(LAPTOP)
    await page.goto(`/finance/credit-notes/${creditNote.id}`)
    const record = new RecordPagePOM(page)
    await expect(await record.step('creditNote.void')).toBeVisible()
    await testInfo.attach('403-before-void-visible-de-1366', { body: await page.screenshot(), contentType: 'image/png' })

    // The member lost the permission meanwhile; the next answer of the API is a 403.
    await page.evaluate(() =>
      window.localStorage.setItem('e2e-permissions-override', JSON.stringify(['credit_note.read', 'invoice.read'])),
    )
    await record.run('creditNote.void')
    await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.creditNotes.detail.voidDialog.confirm }).click()

    await record.expectNotOffered('creditNote.void')
    await testInfo.attach('403-after-void-gone-de-1366', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a record action hidden on the page is absent in Cmd+K, a permitted one stays', async ({ page }, testInfo) => {
    const order = {
      ...createMockSalesOrder({ id: 'so-palette', order_number: 'SO-2026-0777' }),
      items: [{ id: 'line-1' }],
      notes: null,
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) => route.fulfill(json(order)))
    await page.setViewportSize(LAPTOP)
    const deleteOption = page.locator('[role="option"][data-action-id="salesOrder.delete"]')
    const invoiceOption = page.locator('[role="option"][data-action-id="salesOrder.createInvoice"]')

    async function openPalette() {
      await page.goto(`/sales-orders/${order.id}`)
      await expect(page.getByRole('heading', { level: 1, name: order.order_number })).toBeVisible()
      await page.keyboard.press('ControlOrMeta+k')
      await expect(page.getByText('Aktueller Datensatz')).toBeVisible()
    }

    // Permitted: SALES may delete a draft order and create its invoice.
    await asRole(page, 'SALES')
    await openPalette()
    await expect(deleteOption).toBeVisible()
    await expect(invoiceOption).toBeVisible()

    // Hidden: without `sales.order.delete` the delete action leaves the palette, the invoice action stays.
    await page.evaluate(() =>
      window.localStorage.setItem('e2e-permissions-override', JSON.stringify(['sales.order.read', 'sales.order.invoice', 'invoice.read'])),
    )
    await page.keyboard.press('Escape')
    await openPalette()
    await expect(invoiceOption).toBeVisible()
    await expect(deleteOption).toHaveCount(0)
    await testInfo.attach('cmdk-parity-de-1366', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('the view closes to the no-access state when access to the route is lost', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes'), (route) =>
      route.fulfill(json({ data: [], meta: { nextCursor: null, hasNextPage: false } })),
    )
    await page.setViewportSize(LAPTOP)
    await page.goto('/finance/credit-notes')
    await expect(page.getByText('Kein Zugriff')).toHaveCount(0)

    await page.evaluate(() =>
      window.localStorage.setItem('e2e-permissions-override', JSON.stringify(['customer.read'])),
    )
    await reconnect(page)

    await expect(page.getByText('Kein Zugriff')).toBeVisible()
    await testInfo.attach('route-lost-no-access-de-1366', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const [locale, text] of [
    ['de', 'Kein Zugriff'],
    ['en', 'No access'],
  ] as const) {
    test(`a member without roles gets a compact no-access state (${locale}, 375px)`, { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
      await withoutPermissions(page)
      await page.addInitScript((value) => window.localStorage.setItem('acp:ui-language', value), locale)
      await page.setViewportSize(PHONE)
      await page.goto('/dashboard')

      await expect(page.getByText(text, { exact: true })).toBeVisible()
      await expect(page.getByRole('navigation')).toHaveCount(0)
      const signOut = page.getByRole('button').first()
      expect((await signOut.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)

      await testInfo.attach(`no-access-${locale}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('a mechanic profile gets the mechanic shell on a phone', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await asRole(page, 'TECH')
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
    )
    await page.setViewportSize(PHONE)
    await page.goto('/mechanic/queue')

    await expect(page).toHaveURL(/\/mechanic\/queue/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toHaveCount(0)
    await testInfo.attach('mechanic-shell-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
