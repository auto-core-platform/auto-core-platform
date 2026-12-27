import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }

/** AUT-2834: the advisor sees and changes "E-Mail bestätigt" next to the address in the customer record. */

const CUSTOMER_ID = 'cust-email-confirm'
const ORDER_ID = 'order-email-confirm'
const TASK = 'Aufgabe „Bremsen prüfen“ als erledigt markieren'
const copy = deCustomers.detail.emailConfirmation
const editEmail = deCommon.contactValue.editContact.replace('{{field}}', deCustomers.detail.aria.email)

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/** One stored customer for the record and the order; the server's reset on a changed address is mirrored. */
async function mockApi(page: Page, options: { email?: string | null; confirmed?: boolean; patchStatus?: number } = {}) {
  const stored = {
    email: options.email === undefined ? 'jane@example.at' : options.email,
    contact_email_ok: options.confirmed ?? false,
  }
  const patches: unknown[] = []
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/new-address-consent`), { pending: [] })
  await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), {
    data: [],
    meta: { nextCursor: null, hasNextPage: false, limit: 25 },
  })
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/notes`), { data: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      const data = route.request().postDataJSON() as Partial<typeof stored>
      patches.push(data)
      if (options.patchStatus) {
        await route.fulfill({ status: options.patchStatus, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
        return
      }
      if ('email' in data && data.email !== stored.email) stored.contact_email_ok = false
      Object.assign(stored, data)
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith', ...stored })),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...createMockWorkshopOrder({ id: ORDER_ID, status: 'IN_PROGRESS', customer: createMockCustomer({ id: CUSTOMER_ID, ...stored }) }),
        tasks: [{ id: 'TASK-1', title: 'Bremsen prüfen', done: false, status: 'IN_PROGRESS', lineItems: [], mechanicNotes: '' }],
      }),
    }),
  )
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/estimates`, { data: [] })
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/communications`, { data: [] })
  return patches
}

async function openCustomer(page: Page) {
  await new AutoCorePage(page, deCustomers.detail.contactInformation).navigate(`/customers/${CUSTOMER_ID}`)
  await expect(page.getByTestId('customer-contact-card')).toBeVisible()
}

async function attach(page: Page, name: string, testInfo: import('@playwright/test').TestInfo) {
  await page.getByTestId('customer-contact-card').scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  const { width } = viewport

  test.describe(`Customer e-mail confirmation at ${width}px (AUT-2834)`, () => {
    test.use({ viewport })

    test('WHEN the advisor ticks the box THEN it is saved with one click and "Fertigmelden" can notify', async ({ page }, testInfo) => {
      const patches = await mockApi(page)
      await openCustomer(page)

      const box = page.getByRole('checkbox', { name: copy.confirm })
      await expect(box).not.toBeChecked()
      expect((await page.getByTestId('customer-email-confirmation').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      // Before the click: the success toast slides in from past the right edge.
      await expectNoPageScroll(page)
      await box.click()

      await expect(page.getByRole('checkbox', { name: copy.confirmed })).toBeChecked()
      expect(patches).toEqual([{ contact_email_ok: true, expected_values: { contact_email_ok: false } }])
      await attach(page, `customer-email-confirmed-de-${width}`, testInfo)

      await page.goto(`/workshop/orders/${ORDER_ID}`)
      await page.getByRole('checkbox', { name: TASK }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByRole('checkbox', { name: /Kunde benachrichtigen/ })).toBeEnabled()
      await testInfo.attach(`customer-email-confirmed-finish-order-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the address is changed THEN the confirmation is reset and asked again', async ({ page }, testInfo) => {
      await mockApi(page, { confirmed: true })
      await openCustomer(page)
      await expect(page.getByRole('checkbox', { name: copy.confirmed })).toBeChecked()

      await page.getByRole('button', { name: editEmail }).click()
      const input = page.getByRole('textbox', { name: deCustomers.detail.aria.email })
      await input.fill('jane.neu@example.at')
      await input.press('Enter')

      await expect(page.getByRole('checkbox', { name: copy.confirmNew })).not.toBeChecked()
      await attach(page, `customer-email-changed-asks-again-de-${width}`, testInfo)
    })

    test('WHEN a role without write access opens the record THEN it only reads the state', async ({ page }, testInfo) => {
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
      await mockApi(page)
      await openCustomer(page)

      await expect(page.getByTestId('customer-email-confirmation')).toHaveText(copy.unconfirmed)
      await expect(page.getByTestId('customer-email-confirmation').getByRole('checkbox')).toHaveCount(0)
      await attach(page, `customer-email-read-only-de-${width}`, testInfo)
    })

    test('WHEN there is no address THEN no confirmation is offered', async ({ page }, testInfo) => {
      await mockApi(page, { email: null })
      await openCustomer(page)

      await expect(page.getByTestId('customer-email-confirmation')).toHaveCount(0)
      await attach(page, `customer-email-empty-de-${width}`, testInfo)
    })

    test('WHEN saving fails THEN the box stays unticked and an error is shown', async ({ page }, testInfo) => {
      await mockApi(page, { patchStatus: 500 })
      await openCustomer(page)
      await page.getByRole('checkbox', { name: copy.confirm }).click()

      await expect(page.getByText(deCustomers.detail.updateFailed)).toBeVisible()
      await expect(page.getByRole('checkbox', { name: copy.confirm })).not.toBeChecked()
      await testInfo.attach(`customer-email-confirm-failed-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Consent for a new e-mail address (AUT-4700)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the address changes and an earlier consent exists THEN the advisor is asked once', async ({ page }, testInfo) => {
    await mockApi(page)
    const answers: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/new-address-consent`)), async (route) => {
      const post = route.request().method() === 'POST'
      if (post) answers.push(route.request().postDataJSON())
      await route.fulfill({
        status: post ? 201 : 200,
        contentType: 'application/json',
        body: JSON.stringify(
          post ? { recorded: 1 } : { pending: [{ purpose: 'SERVICE_REMINDER', channel: 'EMAIL', company_name: 'Demo GmbH' }] },
        ),
      })
    })
    await openCustomer(page)

    await page.getByRole('button', { name: editEmail }).click()
    const input = page.getByRole('textbox', { name: deCustomers.detail.aria.email })
    await input.fill('jane.neu@example.at')
    await input.press('Enter')

    const dialog = page.getByRole('alertdialog', { name: deCustomers.consent.newAddress.title.email })
    await expect(dialog).toContainText('jane.neu@example.at')
    const agree = dialog.getByRole('button', { name: deCustomers.consent.newAddress.agree })
    await expect.poll(async () => Math.round((await agree.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await expect(async () => {
      const box = await dialog.boundingBox()
      expect(Math.round(box?.x ?? -1)).toBeGreaterThanOrEqual(0)
      expect(Math.round((box?.x ?? 0) + (box?.width ?? 999))).toBeLessThanOrEqual(375)
    }).toPass()
    await testInfo.attach('consent-new-email-question-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await agree.click()
    await expect(dialog).toBeHidden()
    expect(answers).toEqual([{ field: 'email', address: 'jane.neu@example.at' }])
  })
})
