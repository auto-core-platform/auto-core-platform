import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'
import { DE_CUSTOMERS } from './helpers/de-customers'
import { agentProposal, openSupervision, watchErrors } from './helpers/agent-proposals'
import { DE_AGENT } from './helpers/de-agent'
import { heightOf } from './utils/height-of'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2822: the customer dialog and the assistant's approval warn about a taken phone number or UID. */
const D = DE_CUSTOMERS.dialog
const EXISTING = { id: 'cust-existing', display_name: 'Max Mustermann', phone: '+43 664 1234567', vat_id: null, match_reasons: ['phone'] }
const COMPANY = { id: 'cust-company', display_name: 'Muster GmbH', phone: null, vat_id: 'ATU12345678', match_reasons: ['vat_id'] }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
/** National digits, as the backend matcher compares them. */
const national = (phone: string) => phone.replace(/\D/g, '').replace(/^(0043|43|0)/, '').replace(/^0/, '')

async function openDialog(page: Page, posts: Array<Record<string, unknown>>) {
  for (const [path, body] of [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    ['/api/labor/price-groups', { data: [] }],
    ['/api/parts-price-groups', []],
    ['/api/customers/capped-count', { count: 0, isCapped: false }],
  ] as const) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill(json(createMockListResponse([])))
    posts.push(route.request().postDataJSON())
    return route.fulfill({ ...json({ id: 'cust-new', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann' }), status: 201 })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/duplicate-check'), (route) => {
    const query = new URL(route.request().url()).searchParams
    const phone = query.get('phone')
    const hits = [
      ...(phone && national(phone) === national(EXISTING.phone) ? [EXISTING] : []),
      ...(query.get('vat_id') === COMPANY.vat_id ? [COMPANY] : []),
    ]
    return route.fulfill(json({ data: hits }))
  })
  const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer)
  await corePage.navigate('/customers')
  await corePage.createButton.first().click()
}

async function fillCommon(page: Page) {
  await page.getByLabel(D.firstName).fill('Max')
  await page.getByLabel(D.lastName).fill('Mustermann')
  await page.getByLabel(D.street, { exact: true }).fill('Hauptstraße 1')
  await page.getByLabel(D.zip, { exact: true }).fill('1010')
  await page.getByLabel(D.city, { exact: true }).fill('Wien')
}

const createButton = (page: Page) => page.getByRole('button', { name: D.createCustomer, exact: true })
const warning = (page: Page) => page.getByTestId('customer-duplicate-warning')

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Customer duplicate warning at ${viewport.width}px (AUT-2822)`, () => {
    test.use({ viewport })

    test('WHEN the number is taken in any spelling THEN the dialog warns before saving', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      const posts: Array<Record<string, unknown>> = []
      await openDialog(page, posts)
      await fillCommon(page)

      for (const [index, spelling] of ['0664 1234567', '+43 664 1234567', '0664/123 45 67'].entries()) {
        await page.getByLabel(D.phone).fill(spelling)
        await createButton(page).click()
        await expect(warning(page)).toContainText('Max Mustermann, +43 664 1234567 gibt es schon')
        const open = warning(page).getByRole('link', { name: D.duplicate.open })
        await expect(open).toHaveAttribute('href', '/customers/cust-existing')
        await expect.poll(heightOf(open)).toBeGreaterThanOrEqual(44)
        const anyway = warning(page).getByRole('button', { name: D.duplicate.createAnyway })
        await expect.poll(heightOf(anyway)).toBeGreaterThanOrEqual(44)
        await expectNoPageScroll(page)
        await testInfo.attach(`customer-duplicate-phone-spelling${index + 1}-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }
      expect(posts).toHaveLength(0)
      expect(errors).toEqual([])
    })

    test('WHEN "Trotzdem neu anlegen" is pressed THEN the customer is saved with all inputs', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      const posts: Array<Record<string, unknown>> = []
      await openDialog(page, posts)
      await fillCommon(page)
      await page.getByLabel(D.phone).fill('0664 1234567')
      await createButton(page).click()
      await warning(page).getByRole('button', { name: D.duplicate.createAnyway }).click()

      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: D.created })).toBeVisible()
      expect(posts).toEqual([
        expect.objectContaining({ first_name: 'Max', last_name: 'Mustermann', phone: '0664 1234567', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien' }),
      ])
      expect(errors).toEqual([])
      await testInfo.attach(`customer-duplicate-created-anyway-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the UID is taken THEN the dialog names the company', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      const posts: Array<Record<string, unknown>> = []
      await openDialog(page, posts)
      await page.getByRole('combobox').first().click()
      await page.getByRole('option', { name: D.company }).click()
      await page.getByLabel(D.companyName).fill('Zweite Muster GmbH')
      await fillCommon(page)
      await page.getByRole('button', { name: D.moreDetails }).click()
      await page.getByLabel(D.vatId).fill('ATU12345678')
      await createButton(page).click()

      await expect(warning(page)).toContainText('Muster GmbH, ATU12345678 gibt es schon')
      await warning(page).scrollIntoViewIfNeeded()
      expect(posts).toHaveLength(0)
      expect(errors).toEqual([])
      await testInfo.attach(`customer-duplicate-vat-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

test('WHEN the assistant proposes a taken number THEN the approval card warns and links that customer', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  const proposal = {
    ...agentProposal('dup-prop', { actionType: 'customer.create', order: null, payload: { action: 'customer.create' } }),
    preview_json: { preview: { duplicate_candidates: [{ customer_id: 'cust-existing', match_reasons: ['phone'], display_name_initials: 'MM' }] } },
  }
  await openSupervision(page, [proposal] as never)

  const hint = page.getByTestId('proposal-duplicate-dup-prop')
  await expect(hint).toContainText(DE_AGENT.duplicateHint.phone.replace('{{initials}}', 'MM'))
  await expect(hint.getByRole('link', { name: DE_AGENT.duplicateHint.open })).toHaveAttribute('href', '/customers/cust-existing')
  await hint.scrollIntoViewIfNeeded()
  await expectNoPageScroll(page)
  expect(errors).toEqual([])
  await testInfo.attach('customer-proposal-duplicate-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
