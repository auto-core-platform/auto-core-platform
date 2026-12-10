import { test, expect, type Page } from '@playwright/test'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'

/** AUT-1959: without workshop.order.register/create the intake page offers no create actions. */
const SEARCH_RESULT = {
  data: {
    vehicles: [
      {
        id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-1959',
        customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster' },
      },
    ],
    customers: [
      {
        id: 'cus-1', first_name: 'Anna', last_name: 'Muster', email: 'anna@example.com',
        vehicles: [{ id: 'veh-2', make: 'VW', model: 'Golf', plate: 'W-2' }],
      },
    ],
  },
}

async function open(page: Page, permissions: string[], viewport = { width: 1280, height: 800 }, result: unknown = SEARCH_RESULT, query = 'Skoda') {
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissions)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) }),
  )
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill(query)
}

test.describe('AUT-1959: Annahme ohne Schreibrecht', () => {
  test('WHEN accounting opens the intake THEN no Schnellanlage and no Service starten', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, ['customer.read', 'workshop.order.read', 'loaner.vehicle.read'])
    await expect(page.getByText('Skoda Octavia')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Schnellanlage' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Service starten' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Service', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '+ Fahrzeug' })).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-1959-intake-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN accounting opens the intake on a phone THEN the page has no create actions', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, ['customer.read', 'workshop.order.read'], { width: 375, height: 800 })
    await expect(page.getByText('Skoda Octavia')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Schnellanlage' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Service starten' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '+ Fahrzeug' })).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-1959-intake-accounting-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN sales opens the intake THEN Schnellanlage and Service starten stay available', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create'])
    await expect(page.getByRole('button', { name: 'Schnellanlage' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Service starten' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Service', exact: true })).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('aut-1959-intake-sales-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const [term, field, label] of [
    ['WVWZZZ1KZAW000777', 'FIN', 'fin'],
    ['W-777NEU', 'Kennzeichen', 'plate'],
  ] as const) {
    test(`AUT-1949: WHEN no match for ${label} search THEN Neues Fahrzeug anlegen prefills the field`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await open(page, ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create'])
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { vehicles: [], customers: [] } }) }),
      )
      await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill(term)
      await page.getByRole('button', { name: 'Neues Fahrzeug anlegen' }).click()
      await expect(page.getByRole('dialog').getByPlaceholder(field, { exact: true })).toHaveValue(term)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1949-quick-register-prefill-${label}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-1949: WHEN reopened after another search THEN the new term shows and old input is gone', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create'])
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { vehicles: [], customers: [] } }) }),
    )
    const search = page.getByPlaceholder('FIN, Kennzeichen, Kunde')
    await search.fill('WVWZZZ1KZAW000777')
    await page.getByRole('button', { name: 'Neues Fahrzeug anlegen' }).click()
    const dialog = page.getByRole('dialog')
    const field = (name: string) => dialog.getByPlaceholder(name, { exact: true })
    await expect(field('FIN')).toHaveValue('WVWZZZ1KZAW000777')
    await field('Marke').fill('Opel')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await search.fill('W-777NEU')
    await page.getByRole('button', { name: 'Neues Fahrzeug anlegen' }).click()
    await expect(field('Kennzeichen')).toHaveValue('W-777NEU')
    await expect(field('FIN')).toHaveValue('')
    await expect(field('Marke')).toHaveValue('')
    expect(errors).toEqual([])
    await testInfo.attach('aut-1949-quick-register-reopen-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

/** AUT-1944: "+ Fahrzeug" on a customer card opens the quick registration for that customer. */
const CUSTOMER_WITHOUT_VEHICLE = {
  data: {
    vehicles: [],
    customers: [{ id: 'cus-max', first_name: 'Max', last_name: 'Mustermann', email: 'max@example.com', vehicles: [] }],
  },
}
const SALES = ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create']

test.describe('AUT-1944: Fahrzeug für bekannten Kunden anlegen', () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 800 }]) {
    test(`WHEN the advisor clicks + Fahrzeug on a customer without vehicles THEN the customer is preselected and customerId is sent (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      let body: Record<string, unknown> | null = null
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) => {
        body = route.request().postDataJSON()
        return route.fulfill({ json: { id: 'veh-new', customer: { id: 'cus-max' } } })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
        route.request().method() === 'POST' ? route.fulfill({ status: 201, json: { id: 'wo-1' } }) : route.fallback(),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-max'), (route) =>
        route.fulfill({ json: CUSTOMER_WITHOUT_VEHICLE.data.customers[0] }),
      )
      await open(page, SALES, viewport, CUSTOMER_WITHOUT_VEHICLE, 'Mustermann')

      const addVehicle = page.getByRole('button', { name: '+ Fahrzeug' })
      await expect(page.getByText('Max Mustermann')).toBeVisible()
      await expect(addVehicle).toBeVisible()
      await testInfo.attach(`aut-1944-customer-card-add-vehicle-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await addVehicle.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('button', { name: /Max Mustermann/ })).toHaveClass(/bg-accent/)
      await expect(dialog.getByPlaceholder('Vorname', { exact: true })).toHaveCount(0)
      await testInfo.attach(`aut-1944-add-vehicle-customer-preselected-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByPlaceholder('FIN', { exact: true }).fill('WVWZZZ1KZAW000001')
      await dialog.getByPlaceholder('Kennzeichen', { exact: true }).fill('W-ZWEIT')
      await dialog.getByPlaceholder('Marke', { exact: true }).fill('VW')
      await dialog.getByPlaceholder('Modell', { exact: true }).fill('Golf')
      await dialog.getByPlaceholder('Baujahr', { exact: true }).fill('2022')
      await dialog.getByPlaceholder('Kilometerstand (km)').fill('1000')
      await dialog.getByPlaceholder('Tankfüllung (%)').fill('50')
      await dialog.getByRole('button', { name: deWorkshop.orderIntake.createOrder, exact: true }).click()

      await expect.poll(() => body).not.toBeNull()
      expect(body).toMatchObject({ customerId: 'cus-max', vin: 'WVWZZZ1KZAW000001' })
      expect(body).not.toHaveProperty('firstName')
      expect(errors).toEqual([])
    })
  }

  test('WHEN the advisor switches to Neuer Kunde THEN the name fields appear', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-max'), (route) =>
      route.fulfill({ json: CUSTOMER_WITHOUT_VEHICLE.data.customers[0] }),
    )
    await open(page, SALES, { width: 1280, height: 800 }, CUSTOMER_WITHOUT_VEHICLE, 'Mustermann')
    await page.getByRole('button', { name: '+ Fahrzeug' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Neu anlegen' }).click()
    await expect(dialog.getByPlaceholder('Vorname', { exact: true })).toBeVisible()
    await expect(dialog.getByPlaceholder('Nachname', { exact: true })).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('aut-1944-add-vehicle-new-customer-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
