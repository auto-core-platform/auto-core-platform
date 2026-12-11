import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-1832: a vendor needs only a name; email and creditor number are optional and explained. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function openDialog(page: Page, posts: Array<Record<string, unknown>>) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/capped-count'), (route) =>
    route.fulfill(json({ count: posts.length, isCapped: false })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill(json(createMockListResponse([]))))
  // Offen/Überfällig list columns (AUT-1841).
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill(json({ id: 'vendor-new' }, 201))
    }
    const created = posts.length > 0
      ? [createMockVendor({ id: 'vendor-new', name: 'Händler ums Eck', email: null, account_number: null })]
      : []
    return route.fulfill(json(createMockListResponse(created)))
  })
  const corePage = new AutoCorePage(page, deFinance.vendors.list.create)
  await corePage.navigate('/vendors')
  await corePage.createButton.click()
  return page.getByRole('dialog')
}

test.describe('Vendor quick create (AUT-1832)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('saves with the name only and sends no email or creditor number', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posts: Array<Record<string, unknown>> = []
    const dialog = await openDialog(page, posts)
    await dialog.getByLabel(deFinance.columns.name).fill('Händler ums Eck')
    await expect(dialog.getByText(deSettings.brands.multiSelect.placeholder)).toBeVisible()
    await expect(dialog.getByLabel(deFinance.columns.email)).not.toHaveAttribute('required', '')
    await expect(dialog.getByLabel(deFinance.vendors.dialog.accountNumber)).not.toHaveAttribute('required', '')
    await expectNoPageScroll(page)
    await testInfo.attach('vendor-quick-create-name-only-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: deFinance.vendors.dialog.saveVendor }).click()
    await expect.poll(() => posts.length).toBe(1)
    expect(posts[0]).toMatchObject({ name: 'Händler ums Eck', email: null, accountNumber: null })
    await expect(dialog).toBeHidden()
    await expect(page.getByText(deFinance.vendors.dialog.created)).toBeVisible()
    await expect(page.getByText('Händler ums Eck').first()).toBeVisible()
    await testInfo.attach('vendor-quick-create-saved-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('explains the creditor number and still rejects a malformed email in the browser', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const dialog = await openDialog(page, [])
    await expect(dialog.getByLabel(deFinance.vendors.dialog.accountNumber)).toBeVisible()
    await dialog.getByRole('button', { name: deFinance.vendors.dialog.accountNumberHintLabel }).click()
    await expect(page.getByText(deFinance.vendors.dialog.accountNumberHint)).toBeVisible()
    await testInfo.attach('vendor-quick-create-creditor-hint-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Escape')

    await dialog.getByLabel(deFinance.columns.email).fill('kein-email')
    const valid = await dialog.getByLabel(deFinance.columns.email).evaluate((el: HTMLInputElement) => el.validity.valid)
    expect(valid).toBe(false)
    expect(errors).toEqual([])
  })
})
