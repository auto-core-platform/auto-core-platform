import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockJson, openIntakeNewVehicleDialog, shopFormValues, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const conflictBody = {
  statusCode: 409,
  code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
  message: 'A customer with this email already exists under another name.',
  candidateCustomerId: 'cust-max',
  candidateName: 'Max Mustermann',
  candidatePhone: '+43 664 1234567',
  candidateEmailMatch: true,
}

/** Only the one expected 409 of the register call (and the browser's console line for it) may appear. */
const EXPECTED_409 = [/^409: .*\/api\/workshop\/register/, /^console: Failed to load resource.*409/]

/** Records every body; the first answer is the email-match 409, later ones succeed. */
async function mockRegister(page: Page, bodies: Record<string, unknown>[], conflict: Record<string, unknown> = conflictBody) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
    bodies.push(route.request().postDataJSON() as Record<string, unknown>)
    if (bodies.length === 1) await route.fulfill({ status: 409, json: conflict })
    else await route.fulfill({ status: 201, json: { id: 'veh-1', customer: { id: 'cust-max' } } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 201, json: { id: 'wo-1' } })
      : route.fallback(),
  )
}

type FieldOverrides = Partial<Record<'firstName' | 'lastName' | 'email' | 'phone', string>>

async function submitWithSharedEmail(
  page: Page,
  locale: 'de' | 'en',
  overrides: FieldOverrides = {},
  options: Parameters<typeof openIntakeNewVehicleDialog>[3] = {},
) {
  const workshop = locale === 'de' ? deWorkshop : enWorkshop
  const copy = { ...workshop.orderIntake, match: workshop.quickRegister.match }
  const values = shopFormValues(copy, true)
  for (const [key, value] of Object.entries(overrides)) values[copy[key as keyof FieldOverrides]] = value
  const dialog = await openIntakeNewVehicleDialog(page, options.path ? workshop.orders.list.newOrder : workshop.intakeDashboard.quickRegister, values, options)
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
    await expect(dialog.getByLabel(copy.firstName, { exact: true })).toHaveValue('Susanne')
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
    await dialog.getByRole('button', { name: copy.match.phoneKeep }).click()

    await expect.poll(() => bodies.length).toBe(2)
    expect(bodies[1]).toMatchObject({ customerId: 'cust-max' })
  })

  test('different phone is offered, saved only after confirmation', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    const patches: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-max'), async (route) => {
      patches.push(route.request().postDataJSON() as Record<string, unknown>)
      await route.fulfill({ status: 200, json: { id: 'cust-max' } })
    })
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')
    await dialog.getByRole('button', { name: copy.match.useExisting }).click()

    const phoneStep = dialog.getByTestId('customer-match-phone')
    await expect(phoneStep).toContainText('Max Mustermann hat +43 664 1234567. 0699 1111111 als Telefon speichern?')
    await expect(phoneStep).toBeInViewport({ ratio: 1 })
    expect(bodies).toHaveLength(1)
    expect(patches).toHaveLength(0)
    await testInfo.attach('quick-register-match-phone-offer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await phoneStep.getByRole('button', { name: copy.match.phoneSave }).click()
    await expect.poll(() => bodies.length).toBe(2)
    expect(bodies[1]).toMatchObject({ customerId: 'cust-max' })
    expect(bodies[1]).not.toHaveProperty('updatePhone')
    await expect.poll(() => patches).toEqual([{ phone: '0699 1111111' }])
  })

  test('keeping the old phone sends no customer update', async ({ page }) => {
    const bodies: Record<string, unknown>[] = []
    let patched = false
    await mockRegister(page, bodies)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-max'), async (route) => {
      patched = true
      await route.fulfill({ status: 200, json: {} })
    })
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')
    await dialog.getByRole('button', { name: copy.match.useExisting }).click()
    await dialog.getByRole('button', { name: copy.match.phoneKeep }).click()
    await expect.poll(() => bodies.length).toBe(2)
    expect(patched).toBe(false)
  })

  test('create new anyway sends createNewCustomer', async ({ page }) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')
    await dialog.getByRole('button', { name: copy.match.createNew }).click()
    await dialog.getByRole('button', { name: copy.match.createWithoutEmail }).click()

    await expect.poll(() => bodies.length).toBe(2)
    expect(bodies[1]).toMatchObject({ createNewCustomer: true, firstName: 'Susanne' })
    expect(bodies[1]).not.toHaveProperty('customerId')
  })

  test('create new warns the email is not saved and takes another email', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')
    await dialog.getByRole('button', { name: copy.match.createNew }).click()

    const step = dialog.getByTestId('customer-match-new')
    await expect(step).toContainText('Die E-Mail max@example.at gehört schon Max Mustermann und wird beim neuen Kunden nicht gespeichert.')
    await expect(step.getByRole('button', { name: copy.match.createWithoutEmail })).toBeInViewport({ ratio: 1 })
    expect(bodies).toHaveLength(1)
    await testInfo.attach('quick-register-match-email-not-saved-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await step.getByLabel(copy.match.otherEmail).fill('susanne@example.at')
    await step.getByRole('button', { name: copy.match.createWithEmail }).click()
    await expect.poll(() => bodies.length).toBe(2)
    expect(bodies[1]).toMatchObject({ createNewCustomer: true, email: 'susanne@example.at', firstName: 'Susanne' })
  })

  test('phone match with an unused email: no email warning, the typed email is kept', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    const phoneMatch = { ...conflictBody, candidateEmailMatch: undefined }
    await mockRegister(page, bodies, phoneMatch)
    const { dialog, copy } = await submitWithSharedEmail(page, 'de', { email: 'susanne@example.at' })
    await dialog.getByRole('button', { name: copy.match.createNew }).click()

    await expect.poll(() => bodies.length).toBe(2)
    await expect(dialog.getByTestId('customer-match-new')).toHaveCount(0)
    expect(bodies[1]).toMatchObject({ createNewCustomer: true, email: 'susanne@example.at' })
    await testInfo.attach('quick-register-match-phone-only-no-email-warning-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('another email that is malformed shows an error and sends nothing', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')
    await dialog.getByRole('button', { name: copy.match.createNew }).click()
    await dialog.getByLabel(copy.match.otherEmail).fill('susanne')
    await dialog.getByRole('button', { name: copy.match.createWithEmail }).click()
    await expect(dialog.getByText(copy.match.otherEmailInvalid)).toBeVisible()
    expect(bodies).toHaveLength(1)
    await testInfo.attach('quick-register-match-email-invalid-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('editing the form drops the prompt so stale values are never resent', async ({ page }) => {
    await mockRegister(page, [])
    const { dialog, copy } = await submitWithSharedEmail(page, 'de')
    await expect(dialog.getByTestId('customer-match')).toBeVisible()
    await dialog.getByPlaceholder(copy.email, { exact: true }).fill('susanne@example.at')
    await expect(dialog.getByTestId('customer-match')).toBeHidden()
  })
})

test.describe('AUT-2403: Werkstattauftrag anlegen (Auftragsliste)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('asks before dropping the email and before replacing the phone, like the intake page', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, EXPECTED_409)
    const bodies: Record<string, unknown>[] = []
    await mockCursorList(page, { path: '/api/workshop/orders', rows: [] })
    await mockJson(page, '/api/workshop/resources', [])
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithSharedEmail(page, 'de', {}, {
      path: '/workshop/orders',
      afterOpen: async (p) => {
        const open = p.getByRole('dialog')
        await open.getByRole('tab', { name: deWorkshop.orderIntake.tabNewVehicle }).click()
        await open.getByRole('button', { name: 'Neu anlegen', exact: true }).click()
      },
    })
    await dialog.getByRole('button', { name: copy.match.createNew }).click()
    await expect(dialog.getByTestId('customer-match-new')).toContainText('wird beim neuen Kunden nicht gespeichert')
    await testInfo.attach('order-list-match-email-not-saved-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: copy.match.back }).click()
    await dialog.getByRole('button', { name: copy.match.useExisting }).click()
    await expect(dialog.getByTestId('customer-match-phone')).toContainText('0699 1111111 als Telefon speichern?')
    await testInfo.attach('order-list-match-phone-offer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(bodies).toHaveLength(1)
    expect(problems, 'console, page and network errors besides the expected 409').toEqual([])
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
