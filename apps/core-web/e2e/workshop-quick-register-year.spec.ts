import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { openIntakeNewVehicleDialog, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1947/AUT-1961: the build year of a new vehicle starts empty and refuses years above next year; AUT-2836: it may stay empty. */
const LANGUAGES = [
  ['de', deWorkshop],
  ['en', enWorkshop],
] as const

test.use({ viewport: { width: 375, height: 812 } })

for (const [language, copy] of LANGUAGES) {
  const oi = copy.orderIntake
  const values = {
    [oi.vinPlaceholder]: 'W0L0AHL4877000778',
    [oi.platePlaceholder]: 'W-778NEU',
    [oi.makePlaceholder]: 'Opel',
    [oi.modelPlaceholder]: 'Astra',
    [oi.firstName]: 'Erika',
    [oi.lastName]: 'Neukundin',
    [oi.street]: 'Hauptstraße 1',
    [oi.zip]: '1010',
    [oi.city]: 'Wien',
    [oi.odometerPlaceholder]: '12000',
    [oi.fuelPlaceholder]: '50',
  }

  test.describe(`New vehicle build year (${language})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
    })

    test('WHEN the year stays empty THEN the vehicle is registered without one', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      let body: Record<string, unknown> | undefined
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) => {
        body = route.request().postDataJSON() as Record<string, unknown>
        return route.fulfill({ status: 201, json: { id: 'veh-1', customer: { id: 'cust-1' } } })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
        route.fulfill({ status: 201, json: { id: 'wo-1' } }),
      )
      const dialog = await openIntakeNewVehicleDialog(page, copy.intakeDashboard.quickRegister, values)

      await expect(dialog.getByPlaceholder(oi.yearPlaceholder, { exact: true })).toHaveValue('')
      await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeEnabled()
      await expectNoPageScroll(page)
      expect(problems, 'console, page and network errors').toEqual([])
      await testInfo.attach(`aut2836-quick-register-without-year-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: oi.createOrder }).click()

      await expect.poll(() => body).toBeDefined()
      expect(body).not.toHaveProperty('year')
    })

    test('WHEN a year above next year is typed THEN it is refused with the range message', async ({ page }, testInfo) => {
      const dialog = await openIntakeNewVehicleDialog(page, copy.intakeDashboard.quickRegister, { ...values, [oi.yearPlaceholder]: '2099' })

      await expect(dialog.getByText(/1900/)).toBeVisible()
      await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeDisabled()
      await testInfo.attach(`aut1947-year-out-of-range-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a valid year is typed THEN it is sent as a number', async ({ page }, testInfo) => {
      let body: Record<string, unknown> | undefined
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) => {
        body = route.request().postDataJSON() as Record<string, unknown>
        return route.fulfill({ status: 201, json: { id: 'veh-1', customer: { id: 'cust-1' } } })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
        route.fulfill({ status: 201, json: { id: 'wo-1' } }),
      )
      const dialog = await openIntakeNewVehicleDialog(page, copy.intakeDashboard.quickRegister, { ...values, [oi.yearPlaceholder]: '2018' })
      await testInfo.attach(`aut1947-year-saved-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: oi.createOrder }).click()

      await expect.poll(() => body?.year).toBe(2018)
    })
  })
}
