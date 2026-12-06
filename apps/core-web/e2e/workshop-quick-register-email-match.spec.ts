import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const qr = deWorkshop.quickRegister

const conflictBody = {
  statusCode: 409,
  code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
  message: 'A customer with this email already exists under another name.',
  candidateCustomerId: 'cust-max',
  candidateName: 'Max Mustermann',
  candidatePhone: '+43 664 1234567',
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/** Registers every body; the first answer is the email-match 409, later ones succeed. */
async function mockRegister(page: Page, bodies: Record<string, unknown>[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
    bodies.push(route.request().postDataJSON() as Record<string, unknown>)
    if (bodies.length === 1) await route.fulfill({ status: 409, json: conflictBody })
    else await route.fulfill({ status: 201, json: { id: 'veh-1' } })
  })
}

async function fillAndSubmit(page: Page, labels: typeof qr) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await new AutoCorePage(page, '').navigate('/workshop/intake')
  await page.getByRole('button', { name: deWorkshop.intakeDashboard.quickRegister }).click()
  const dialog = page.getByRole('dialog')
  const values: Record<string, string> = {
    [labels.vin]: 'ZFA31200000999001',
    [labels.plate]: 'W-NEU2',
    [labels.make]: 'Fiat',
    [labels.model]: 'Punto',
    [labels.firstName]: 'Susanne',
    [labels.lastName]: 'Andere',
    [labels.email]: 'max@example.at',
    [labels.phone]: '0699 1111111',
  }
  for (const [label, value] of Object.entries(values)) {
    await dialog.getByLabel(label, { exact: true }).fill(value)
  }
  await dialog.getByRole('button', { name: labels.register }).click()
  return dialog
}

test.describe('AUT-1943: Schnellanlage mit vorhandener E-Mail', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('asks before using the existing customer and keeps the input', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const dialog = await fillAndSubmit(page, qr)

    const match = dialog.getByTestId('customer-match')
    await expect(match).toContainText('Max Mustermann, +43 664 1234567')
    await expect(match.getByRole('button', { name: qr.match.useExisting })).toBeVisible()
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('customerId')
    await expect(dialog.getByLabel(qr.firstName, { exact: true })).toHaveValue('Susanne')
    await expect(dialog.getByLabel(qr.phone, { exact: true })).toHaveValue('0699 1111111')
    await testInfo.attach('quick-register-email-match-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('use existing customer sends the explicit customerId', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const dialog = await fillAndSubmit(page, qr)
    await dialog.getByRole('button', { name: qr.match.useExisting }).click()

    await expect(page.getByText(qr.success)).toBeVisible()
    expect(bodies[1]).toMatchObject({ customerId: 'cust-max' })
    await testInfo.attach('quick-register-email-match-use-existing-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('create new anyway sends createNewCustomer', async ({ page }, testInfo) => {
    const bodies: Record<string, unknown>[] = []
    await mockRegister(page, bodies)
    const dialog = await fillAndSubmit(page, qr)
    await dialog.getByRole('button', { name: qr.match.createNew }).click()

    await expect(page.getByText(qr.success)).toBeVisible()
    expect(bodies[1]).toMatchObject({ createNewCustomer: true, firstName: 'Susanne' })
    expect(bodies[1]).not.toHaveProperty('customerId')
    await testInfo.attach('quick-register-email-match-create-new-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1943: EN', () => {
  test.use({ viewport: { width: 375, height: 812 }, locale: 'en-US' })

  test('shows the English match prompt', async ({ page }, testInfo) => {
    await mockRegister(page, [])
    const en = enWorkshop.quickRegister
    await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'))
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', [])
    await new AutoCorePage(page, '').navigate('/workshop/intake')
    await page.getByRole('button', { name: enWorkshop.intakeDashboard.quickRegister }).click()
    const dialog = page.getByRole('dialog')
    for (const [label, value] of Object.entries({
      [en.vin]: 'ZFA31200000999001', [en.plate]: 'W-NEU2', [en.make]: 'Fiat', [en.model]: 'Punto',
      [en.firstName]: 'Susanne', [en.lastName]: 'Andere', [en.email]: 'max@example.at',
    })) {
      await dialog.getByLabel(label, { exact: true }).fill(value)
    }
    await dialog.getByRole('button', { name: en.register }).click()
    await expect(dialog.getByRole('button', { name: en.match.useExisting })).toBeVisible()
    await testInfo.attach('quick-register-email-match-en-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
