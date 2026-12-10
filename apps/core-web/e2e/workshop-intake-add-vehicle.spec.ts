import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'

/** AUT-1944: "+ Fahrzeug" on a customer card opens the quick registration for that customer. */
const SEARCH_RESULT = {
  data: {
    vehicles: [],
    customers: [
      { id: 'cus-max', first_name: 'Max', last_name: 'Mustermann', email: 'max@example.com', vehicles: [] },
    ],
  },
}

async function open(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), [
    'customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create',
  ])
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: SEARCH_RESULT }))
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Mustermann')
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 800 }]) {
  test(`WHEN the advisor clicks + Fahrzeug on a customer without vehicles THEN customerId is sent (${viewport.width}px)`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    let body: Record<string, unknown> | null = null
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) => {
      body = route.request().postDataJSON()
      return route.fulfill({ json: { id: 'ord-1' } })
    })
    await open(page, viewport)

    await page.getByRole('button', { name: '+ Fahrzeug' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('quick-register-customer')).toHaveText(/Max Mustermann/)
    await expect(dialog.getByLabel('Vorname')).toHaveCount(0)
    await testInfo.attach(`aut-1944-add-vehicle-customer-preselected-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByLabel('FIN').fill('WVWZZZ1KZAW000001')
    await dialog.getByLabel('Kennzeichen').fill('W-ZWEIT')
    await dialog.getByLabel('Marke').fill('VW')
    await dialog.getByLabel('Modell').fill('Golf')
    await dialog.getByLabel('Baujahr').fill('2022')
    await dialog.getByRole('button', { name: 'Registrieren' }).click()

    await expect(dialog).toBeHidden()
    expect(body).toMatchObject({ customerId: 'cus-max', vin: 'WVWZZZ1KZAW000001' })
    expect(body).not.toHaveProperty('firstName')
    expect(errors).toEqual([])
  })
}

test('WHEN the advisor switches to Neuer Kunde THEN the name fields appear', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await open(page, { width: 1280, height: 800 })
  await page.getByRole('button', { name: '+ Fahrzeug' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Neuer Kunde' }).click()
  await expect(dialog.getByLabel('Vorname')).toBeVisible()
  await expect(dialog.getByLabel('Nachname')).toBeVisible()
  expect(errors).toEqual([])
  await testInfo.attach('aut-1944-add-vehicle-new-customer-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
