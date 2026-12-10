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

const EXPECTED_409 = [/^409: .*\/api\/workshop\/register/, /^console: Failed to load resource.*409/]

/** The first register call answers with the phone/name match 409, later ones succeed. */
async function mockRegister(page: Page, bodies: Record<string, unknown>[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
    bodies.push(route.request().postDataJSON() as Record<string, unknown>)
    if (bodies.length === 1) await route.fulfill({ status: 409, json: conflictBody })
    else await route.fulfill({ status: 201, json: { id: 'veh-1' } })
  })
}

/** Same person, same phone in the national spelling, but another email. */
async function submitWithKnownPhone(page: Page, locale: 'de' | 'en') {
  const copyRoot = locale === 'de' ? deWorkshop : enWorkshop
  const copy = copyRoot.quickRegister
  const values = {
    ...shopFormValues(copy, true),
    [copy.firstName]: 'Max',
    [copy.lastName]: 'Mustermann',
    [copy.email]: 'max.m@example.at',
    [copy.phone]: '0664 1234567',
  }
  const dialog = await openQuickRegisterDialog(page, copyRoot.intakeDashboard.quickRegister, values)
  await dialog.getByRole('button', { name: copy.register }).click()
  return { dialog, copy }
}

test.describe('AUT-1945: Schnellanlage mit bekannter Telefonnummer', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('offers the customer with the same phone before saving', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, EXPECTED_409)
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithKnownPhone(page, 'de')

    const match = dialog.getByTestId('customer-match')
    await expect(match.getByText(copy.match.title)).toBeInViewport({ ratio: 1 })
    await expect(match.getByText('Max Mustermann, +43 664 1234567')).toBeInViewport({ ratio: 1 })
    await expect(match.getByRole('button', { name: copy.match.useExisting })).toBeInViewport({ ratio: 1 })
    await expect(match.getByRole('button', { name: copy.match.createNew })).toBeInViewport({ ratio: 1 })
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ phone: '0664 1234567' })
    expect(problems, 'console, page and network errors besides the expected 409').toEqual([])
    await testInfo.attach('quick-register-phone-match-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('use existing customer sends the explicit customerId', async ({ page }) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithKnownPhone(page, 'de')
    await dialog.getByRole('button', { name: copy.match.useExisting }).click()

    await expect(page.getByText(copy.success)).toBeVisible()
    expect(bodies[1]).toMatchObject({ customerId: 'cust-max' })
  })

  test('create new anyway stays possible', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const { dialog, copy } = await submitWithKnownPhone(page, 'de')
    await dialog.getByRole('button', { name: copy.match.createNew }).click()

    await expect(page.getByText(copy.success)).toBeVisible()
    expect(bodies[1]).toMatchObject({ createNewCustomer: true, firstName: 'Max' })
    expect(bodies[1]).not.toHaveProperty('customerId')
    await testInfo.attach('quick-register-phone-match-create-new-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1945: EN', () => {
  test.use({ viewport: { width: 375, height: 812 }, locale: 'en-US' })

  test('shows the English match prompt in view', async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'))
    const problems = watchForErrors(page, EXPECTED_409)
    await mockRegister(page, [])
    const { dialog, copy } = await submitWithKnownPhone(page, 'en')

    const match = dialog.getByTestId('customer-match')
    await expect(match.getByText(copy.match.title)).toBeInViewport({ ratio: 1 })
    await expect(match.getByRole('button', { name: copy.match.useExisting })).toBeInViewport({ ratio: 1 })
    expect(problems, 'console, page and network errors besides the expected 409').toEqual([])
    await testInfo.attach('quick-register-phone-match-en-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
