import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'

/** AUT-1963: a vehicle without holder explains itself and offers "Kunde zuordnen" instead of a dead "Annehmen". */
const VEHICLE_ID = 'e0000000-0000-4000-8000-000000001963'
const CUSTOMER = {
  id: 'cus-1963', type: 'PERSON', first_name: 'Anna', last_name: 'Muster', company_name: null, email: 'anna@example.com',
}
const OWNERLESS = { id: VEHICLE_ID, year: 2022, make: 'VW', model: 'Polo', vin: 'WVWZZZ6RZ0U000001', plate: 'W-ERS1UA', customer: null }

const OPERATOR = ['customer.read', 'vehicle.update', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create']

async function setup(page: Page, permissions: string[], viewport = { width: 1280, height: 900 }) {
  let owner: typeof CUSTOMER | null = null
  const patches: Record<string, unknown>[] = []
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissions)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
    route.fulfill({ json: { data: { vehicles: [{ ...OWNERLESS, customer: owner }], customers: [] } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill({ json: { data: [CUSTOMER], meta: { total: 1, page: 1, limit: 10, totalPages: 1 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER.id}`), (route) => route.fulfill({ json: { ...CUSTOMER, phone: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}`), (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON() as Record<string, unknown>)
      owner = CUSTOMER
      return route.fulfill({ json: { ...OWNERLESS, customer: CUSTOMER } })
    }
    return route.fulfill({ json: { ...OWNERLESS, customer: owner } })
  })
  await page.route(new RegExp(`/api/vehicles/${VEHICLE_ID}/notices`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 0 } } }),
  )
  await mockEmptyLastOdometer(page)
  return patches
}

async function assignViaDialog(page: Page) {
  await page.getByRole('button', { name: 'Kunde zuordnen' }).click()
  const dialog = page.getByRole('dialog', { name: 'Kunde zuordnen' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: /Anna Muster/ }).click()
  await dialog.getByRole('button', { name: 'Zuordnen' }).click()
}

test.describe('AUT-1963: Fahrzeug ohne Halter', () => {
  test('WHEN searching an ownerless vehicle THEN the card explains it and assigning opens "Annehmen"', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const patches = await setup(page, OPERATOR)
    await page.goto('/workshop/intake')
    await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('W-ERS1UA')
    await expect(page.getByTestId('intake-no-owner')).toContainText('Kein Halter hinterlegt')
    await expect(page.getByRole('button', { name: 'Annehmen', exact: true })).toHaveCount(0)
    await testInfo.attach('intake-no-owner-card-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await assignViaDialog(page)
    await expect.poll(() => patches[0]).toEqual({ customer_id: CUSTOMER.id })
    await expect(page.getByLabel('Kilometerstand (km)', { exact: true })).toBeVisible()
    await testInfo.attach('intake-no-owner-assigned-service-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click()
    await expect(page.getByText('Halter: Anna Muster')).toBeVisible()
    await expect(page.getByTestId('intake-no-owner')).toHaveCount(0)
    await testInfo.attach('intake-no-owner-card-refreshed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN opened with ?vehicleId= of an ownerless vehicle THEN a hint with "Kunde zuordnen" shows', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setup(page, OPERATOR, { width: 375, height: 800 })
    await page.goto(`/workshop/intake?vehicleId=${VEHICLE_ID}`)
    const hint = page.getByTestId('intake-prefill-no-owner')
    await expect(hint).toContainText('Kein Halter hinterlegt')
    const action = hint.getByRole('button', { name: 'Kunde zuordnen' })
    expect((await action.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('intake-prefill-no-owner-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await assignViaDialog(page)
    await expect(page.getByLabel('Kilometerstand (km)', { exact: true })).toBeVisible()
    expect(errors).toEqual([])
  })

  test('WHEN the member may not edit vehicles THEN the hint shows without the assign action', async ({ page }, testInfo) => {
    await setup(page, OPERATOR.filter((p) => p !== 'vehicle.update'))
    await page.goto(`/workshop/intake?vehicleId=${VEHICLE_ID}`)
    await expect(page.getByTestId('intake-prefill-no-owner')).toContainText('Kein Halter hinterlegt')
    await expect(page.getByRole('button', { name: 'Kunde zuordnen' })).toHaveCount(0)
    await testInfo.attach('intake-no-owner-no-permission-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
