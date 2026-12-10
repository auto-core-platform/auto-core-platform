import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { openQuickRegisterDialog, shopFormValues, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const conflictBody = {
  statusCode: 409,
  code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
  message: 'A customer with this email already exists under another name.',
  candidateCustomerId: 'cust-max',
  candidateName: 'Max Mustermann',
  candidatePhone: '+43 664 1234567',
}

/** Only the one expected 409 of the register call (and the browser's console line for it) may appear. */
const EXPECTED_409 = [/^409: .*\/api\/workshop\/register/, /^console: Failed to load resource.*409/]

/** Records every body; the first answer is the email-match 409, later ones succeed. */
async function mockRegister(page: Page, bodies: Record<string, unknown>[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
    bodies.push(route.request().postDataJSON() as Record<string, unknown>)
    if (bodies.length === 1) await route.fulfill({ status: 409, json: conflictBody })
    else await route.fulfill({ status: 201, json: { id: 'veh-1' } })
  })
}

type FieldOverrides = Partial<Record<'firstName' | 'lastName' | 'email' | 'phone', string>>

/** How the existing customer is found: the form values that make the (mocked) 409 happen, and the evidence names. */
const MATCH_ROWS: { label: string; overrides: FieldOverrides; shot: string }[] = [
  { label: 'email (AUT-1943)', overrides: {}, shot: 'quick-register-email-match' },
  // AUT-1945: same person and phone in the national spelling, another email; the backend answers with the same 409.
  {
    label: 'phone (AUT-1945)',
    overrides: { firstName: 'Max', lastName: 'Mustermann', email: 'max.m@example.at', phone: '0664 1234567' },
    shot: 'quick-register-phone-match',
  },
]

async function submitWithSharedEmail(page: Page, locale: 'de' | 'en', overrides: FieldOverrides = {}) {
  const copy = (locale === 'de' ? deWorkshop : enWorkshop).quickRegister
  const open = (locale === 'de' ? deWorkshop : enWorkshop).intakeDashboard.quickRegister
  const values = shopFormValues(copy, true)
  for (const [key, value] of Object.entries(overrides)) values[copy[key as keyof FieldOverrides]] = value
  const dialog = await openQuickRegisterDialog(page, open, values)
  await dialog.getByRole('button', { name: copy.register }).click()
  return { dialog, copy }
}

for (const row of MATCH_ROWS) {
  const typed = { firstName: 'Susanne', phone: '0699 1111111', ...row.overrides }

  test.describe(`Schnellanlage mit vorhandenem Kunden: ${row.label}`, () => {
    test.use({ viewport: { width: 375, height: 812 } })

    test('asks before using the existing customer and keeps the input', async ({ page }, testInfo) => {
      const problems = watchForErrors(page, EXPECTED_409)
      const bodies: Record<string, unknown>[] = []
      await mockRegister(page, bodies)
      const { dialog, copy } = await submitWithSharedEmail(page, 'de', row.overrides)

      const match = dialog.getByTestId('customer-match')
      await expect(match.getByText(copy.match.title)).toBeInViewport({ ratio: 1 })
      await expect(match.getByText('Max Mustermann, +43 664 1234567')).toBeInViewport({ ratio: 1 })
      await expect(match.getByRole('button', { name: copy.match.useExisting })).toBeInViewport({ ratio: 1 })
      await expect(match.getByRole('button', { name: copy.match.createNew })).toBeInViewport({ ratio: 1 })
      expect(bodies).toHaveLength(1)
      expect(bodies[0]).not.toHaveProperty('customerId')
      await expect(dialog.getByLabel(copy.firstName, { exact: true })).toHaveValue(typed.firstName)
      await expect(dialog.getByLabel(copy.phone, { exact: true })).toHaveValue(typed.phone)
      expect(problems, 'console, page and network errors besides the expected 409').toEqual([])
      await testInfo.attach(`${row.shot}-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('use existing customer sends the explicit customerId', async ({ page }) => {
      const bodies: Record<string, unknown>[] = []
      await mockRegister(page, bodies)
      const { dialog, copy } = await submitWithSharedEmail(page, 'de', row.overrides)
      await dialog.getByRole('button', { name: copy.match.useExisting }).click()

      await expect(page.getByText(copy.success)).toBeVisible()
      expect(bodies[1]).toMatchObject({ customerId: 'cust-max' })
    })

    test('create new anyway sends createNewCustomer', async ({ page }, testInfo) => {
      const bodies: Record<string, unknown>[] = []
      await mockRegister(page, bodies)
      const { dialog, copy } = await submitWithSharedEmail(page, 'de', row.overrides)
      await dialog.getByRole('button', { name: copy.match.createNew }).click()

      await expect(page.getByText(copy.success)).toBeVisible()
      expect(bodies[1]).toMatchObject({ createNewCustomer: true, firstName: typed.firstName })
      expect(bodies[1]).not.toHaveProperty('customerId')
      await testInfo.attach(`${row.shot}-create-new-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('editing the form drops the prompt so stale values are never resent', async ({ page }) => {
      await mockRegister(page, [])
      const { dialog, copy } = await submitWithSharedEmail(page, 'de', row.overrides)
      await expect(dialog.getByTestId('customer-match')).toBeVisible()
      await dialog.getByLabel(copy.email, { exact: true }).fill('susanne@example.at')
      await expect(dialog.getByTestId('customer-match')).toBeHidden()
    })
  })

  test.describe(`EN: ${row.label}`, () => {
    test.use({ viewport: { width: 375, height: 812 }, locale: 'en-US' })

    test('shows the English match prompt in view', async ({ page }, testInfo) => {
      await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'))
      const problems = watchForErrors(page, EXPECTED_409)
      await mockRegister(page, [])
      const { dialog, copy } = await submitWithSharedEmail(page, 'en', row.overrides)

      const match = dialog.getByTestId('customer-match')
      await expect(match.getByText(copy.match.title)).toBeInViewport({ ratio: 1 })
      await expect(match.getByText('Max Mustermann, +43 664 1234567')).toBeInViewport({ ratio: 1 })
      await expect(match.getByRole('button', { name: copy.match.useExisting })).toBeInViewport({ ratio: 1 })
      expect(problems, 'console, page and network errors besides the expected 409').toEqual([])
      await testInfo.attach(`${row.shot}-en-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
