import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { watchForErrors } from './helpers/quick-register'
import { mockCursorList } from './utils/cursor-list-mock'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-2695 Szenario 5: die Anlegen-Knöpfe in Kunden- und Fahrzeugliste heißen „Neuer Kunde“ bzw. „Neues Fahrzeug“. */
const WIDTHS = [375, 1280] as const

async function mockBase(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
}

for (const width of WIDTHS) {
  test.describe(`AUT-2695 Anlegen-Knöpfe (${width}px)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 812 : 900 } })

    test('Szenario 5: Kundenliste zeigt „Neuer Kunde“', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockBase(page)
      await mockCursorList(page, { path: '/api/customers', rows: [] })
      await new AutoCorePage(page, '').navigate('/customers')
      const button = page.getByRole('button', { name: 'Neuer Kunde', exact: true })
      await expect(button).toBeVisible()
      expect(deCustomers.list.addCustomer).toBe('Neuer Kunde')
      await testInfo.attach(`aut2695-customers-new-button-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console, page and network errors').toEqual([])
    })

    test('Szenario 5: Fahrzeugliste zeigt „Neues Fahrzeug“', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockBase(page)
      await mockCursorList(page, { path: '/api/vehicles', rows: [] })
      await new AutoCorePage(page, '').navigate('/vehicles')
      const button = page.getByRole('button', { name: 'Neues Fahrzeug', exact: true })
      await expect(button).toBeVisible()
      expect(deVehicles.list.addVehicle).toBe('Neues Fahrzeug')
      await testInfo.attach(`aut2695-vehicles-new-button-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console, page and network errors').toEqual([])
    })
  })
}
