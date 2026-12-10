import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { openIntakeNewVehicleDialog, shopFormValues, watchForErrors } from './helpers/quick-register'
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
    else await route.fulfill({ status: 201, json: { id: 'veh-1', customer: { id: 'cust-max' } } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ status: 201, json: { id: 'wo-1' } }),
  )
}

type FieldOverrides = Partial<Record<'firstName' | 'lastName' | 'email' | 'phone', string>>

async function submitWithSharedEmail(page: Page, locale: 'de' | 'en', overrides: FieldOverrides = {}) {
  const workshop = locale === 'de' ? deWorkshop : enWorkshop
  const copy = { ...workshop.orderIntake, match: workshop.quickRegister.match }
  const values = shopFormValues(copy, true)
  for (const [key, value] of Object.entries(overrides)) values[copy[key as keyof FieldOverrides]] = value
  const dialog = await openIntakeNewVehicleDialog(page, workshop.intakeDashboard.quickRegister, values)
  await dialog.getByRole('button', { name: copy.createOrder }).click()
  return { dialog, copy }
}

test.describe('AUT-1943/AUT-1961: Annahme mit vorhandener E-Mail', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('asks before using the existing customer and keeps the input', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, EXPECTED_409)
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')

    const match = dialog.getByTestId('customer-match')
    await expect(match.getByText(copy.match.title)).toBeInViewport({ ratio: 1 })
    await expect(match.getByText('Max Mustermann, +43 664 1234567')).toBeInViewport({ ratio: 1 })
    await expect(match.getByRole('button', { name: copy.match.useExisting })).toBeInViewport({ ratio: 1 })
    await expect(match.getByRole('button', { name: copy.match.createNew })).toBeInViewport({ ratio: 1 })
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('customerId')
    await expect(dialog.getByPlaceholder(copy.firstName, { exact: true })).toHaveValue('Susanne')
    await expect(dialog.getByPlaceholder(copy.phone, { exact: true })).toHaveValue('0699 1111111')
    expect(problems, 'console, page and network errors besides the expected 409').toEqual([])
    await testInfo.attach('quick-register-email-match-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('use existing customer sends the explicit customerId', async ({ page }) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')
    await dialog.getByRole('button', { name: copy.match.useExisting }).click()

    await expect.poll(() => bodies.length).toBe(2)
    expect(bodies[1]).toMatchObject({ customerId: 'cust-max' })
  })

  test('create new anyway sends createNewCustomer', async ({ page }) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')
    await dialog.getByRole('button', { name: copy.match.createNew }).click()

    await expect.poll(() => bodies.length).toBe(2)
    expect(bodies[1]).toMatchObject({ createNewCustomer: true, firstName: 'Susanne' })
    expect(bodies[1]).not.toHaveProperty('customerId')
  })

  test('editing the form drops the prompt so stale values are never resent', async ({ page }) => {
    await mockRegister(page, [])
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')
    await expect(dialog.getByTestId('customer-match')).toBeVisible()
    await dialog.getByPlaceholder(copy.email, { exact: true }).fill('susanne@example.at')
    await expect(dialog.getByTestId('customer-match')).toBeHidden()
  })
})

test.describe('AUT-1945: Annahme mit gleicher Telefonnummer und Name', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the same prompt appears for another email and sends no customerId before the choice', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, EXPECTED_409)
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithSharedEmail(page, 'de', {
      firstName: 'Max', lastName: 'Mustermann', email: 'max.m@example.at', phone: '0664 1234567',
    })

    const match = dialog.getByTestId('customer-match')
    await expect(match.getByText(copy.match.title)).toBeInViewport({ ratio: 1 })
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('customerId')
    await expect(dialog.getByPlaceholder(copy.phone, { exact: true })).toHaveValue('0664 1234567')
    expect(problems, 'console, page and network errors besides the expected 409').toEqual([])
    await testInfo.attach('quick-register-phone-match-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1943: EN', () => {
  test.use({ viewport: { width: 375, height: 812 }, locale: 'en-US' })

  test('shows the English match prompt in view', async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'))
    const problems = watchForErrors(page, EXPECTED_409)
    await mockRegister(page, [])
    const { dialog, copy } = await submitWithSharedEmail(page, 'en')

    const match = dialog.getByTestId('customer-match')
    await expect(match.getByText(copy.match.title)).toBeInViewport({ ratio: 1 })
    await expect(match.getByText('Max Mustermann, +43 664 1234567')).toBeInViewport({ ratio: 1 })
    await expect(match.getByRole('button', { name: copy.match.useExisting })).toBeInViewport({ ratio: 1 })
    expect(problems, 'console, page and network errors besides the expected 409').toEqual([])
    await testInfo.attach('quick-register-email-match-en-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
