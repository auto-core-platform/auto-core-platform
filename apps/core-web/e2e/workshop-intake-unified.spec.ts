import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

/** AUT-1961: /workshop/intake opens the same intake dialog as the order list. */
const VIN = 'WVWZZZ1KZ6W000001'
const SEARCH_RESULT = {
  data: {
    vehicles: [
      {
        id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-1961',
        customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', block_level: 'NONE' },
      },
    ],
    customers: [],
  },
}

async function openIntake(page: Page, search: unknown) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/workshop/search', search)
  await mockJson(page, '/api/vehicles/veh-1', { ...SEARCH_RESULT.data.vehicles[0] })
  await mockJson(page, '/api/vehicles/veh-1/notices', { data: [], open_count: 0 })
  await new AutoCorePage(page, '').navigate('/workshop/intake')
}

test.describe('AUT-1961: eine Annahme für alle Einstiege', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('Schnellanlage opens the shared dialog on the new vehicle tab with a new customer', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, { data: { vehicles: [], customers: [] } })
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.quickRegister }).click()

    const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
    await expect(dialog.getByRole('tab', { name: deWorkshop.orderIntake.tabNewVehicle })).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.getByPlaceholder(deWorkshop.orderIntake.firstName, { exact: true })).toBeVisible()
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-page-shared-dialog-new-vehicle-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Service starten preselects the vehicle in the shared dialog', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, SEARCH_RESULT)
    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill('Skoda')
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.startService }).click()

    const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
    await expect(dialog.getByText('Anna Muster').first()).toBeVisible()
    await expect(dialog.getByRole('button', { name: deWorkshop.orderIntake.createOrder })).toBeDisabled()
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-page-shared-dialog-vehicle-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('an empty search offers the shared dialog with the typed VIN', async ({ page }, testInfo) => {
    await openIntake(page, { data: { vehicles: [], customers: [] } })
    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill(VIN)
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.registerNew }).click()

    const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
    await expect(dialog.getByPlaceholder(deWorkshop.orderIntake.vinPlaceholder, { exact: true })).toHaveValue(VIN)
    await testInfo.attach('intake-page-empty-search-vin-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('shows the English dialog title', async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'))
    await openIntake(page, { data: { vehicles: [], customers: [] } })
    await page.getByRole('button', { name: enWorkshop.intakeDashboard.quickRegister }).click()

    await expect(page.getByRole('dialog', { name: enWorkshop.orderIntake.title })).toBeVisible()
    await testInfo.attach('intake-page-shared-dialog-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
