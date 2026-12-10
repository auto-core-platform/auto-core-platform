import { test, expect, type Page } from '@playwright/test'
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

async function open(page: Page, permissions: string[], viewport = { width: 1280, height: 800 }) {
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissions)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SEARCH_RESULT) }),
  )
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Skoda')
}

test.describe('AUT-1959: Annahme ohne Schreibrecht', () => {
  test('WHEN accounting opens the intake THEN no Schnellanlage and no Service starten', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, ['customer.read', 'workshop.order.read', 'loaner.vehicle.read'])
    await expect(page.getByText('Skoda Octavia')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Schnellanlage' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Service starten' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Service', exact: true })).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-1959-intake-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN accounting opens the intake on a phone THEN the page has no create actions', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open(page, ['customer.read', 'workshop.order.read'], { width: 375, height: 800 })
    await expect(page.getByText('Skoda Octavia')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Schnellanlage' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Service starten' })).toHaveCount(0)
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
