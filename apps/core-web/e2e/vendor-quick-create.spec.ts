import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockVendor } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/duplicates'), (route) => route.fulfill(json([])))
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

  test('WHEN all letterhead data is typed with Tab and Enter THEN one save creates the vendor within 5 clicks', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posts: Array<Record<string, unknown>> = []
    // Click 1: "Lieferant" (inside openDialog).
    const dialog = await openDialog(page, posts)
    let clicks = 1
    const typeAndTab = async (label: string, value: string) => {
      await expect(dialog.getByLabel(label, { exact: true })).toBeFocused()
      await page.keyboard.type(value)
      await page.keyboard.press('Tab')
    }

    await dialog.getByLabel(deFinance.columns.name).fill('Händler ums Eck')
    await dialog.getByRole('button', { name: deFinance.vendors.dialog.moreDetails }).click()
    clicks += 1
    await page.keyboard.press('Tab')
    const { address, contacts, bank, paymentTerms } = deFinance.vendors.detail
    await typeAndTab(address.street, 'Ring 1')
    await typeAndTab(address.zip, '1010')
    await typeAndTab(address.city, 'Wien')
    await typeAndTab(address.country, 'AT')
    await typeAndTab(contacts.phone, '+43 1 234567')
    await typeAndTab(deFinance.columns.email, 'office@example.test')
    await typeAndTab(address.vatId, 'ATU12345678')
    await typeAndTab(bank.iban, 'AT61 1904 3002 3457 3201')
    await typeAndTab(deFinance.vendors.dialog.ownCustomerNumber, 'K-77')
    await typeAndTab(paymentTerms.netDays, '30')
    await typeAndTab(paymentTerms.skontoDays, '10')
    await expect(dialog.getByLabel(paymentTerms.skontoPercent)).toBeFocused()
    await page.keyboard.type('2')
    const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await testInfo.attach('vendor-create-all-details-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Enter')

    await expect(dialog).toBeHidden()
    await expect.poll(() => posts.length).toBe(1)
    expect(posts[0]).toMatchObject({
      name: 'Händler ums Eck',
      addressStreet: 'Ring 1',
      addressCity: 'Wien',
      phone: '+43 1 234567',
      vatId: 'ATU12345678',
      iban: 'AT611904300234573201',
      ownCustomerNumber: 'K-77',
      paymentTermDays: 30,
      skontoDays: 10,
      skontoPercent: 2,
    })
    expect(clicks).toBeLessThanOrEqual(5)
    expect(errors).toEqual([])
  })
})
