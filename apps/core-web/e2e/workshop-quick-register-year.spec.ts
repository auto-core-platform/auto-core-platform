import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { openQuickRegisterDialog, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-1947: the Schnellanlage build year starts empty and refuses years above next year. */
const LANGUAGES = [
  ['de', deWorkshop],
  ['en', enWorkshop],
] as const

test.use({ viewport: { width: 375, height: 812 } })

for (const [language, copy] of LANGUAGES) {
  const qr = copy.quickRegister
  const values = {
    [qr.vin]: 'W0L0AHL4877000778',
    [qr.plate]: 'W-778NEU',
    [qr.make]: 'Opel',
    [qr.model]: 'Astra',
    [qr.firstName]: 'Erika',
    [qr.lastName]: 'Neukundin',
  }

  test.describe(`Quick register build year (${language})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
    })

    test('WHEN the dialog opens THEN the year is empty and saving without it is refused', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const posts: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) => {
        posts.push(route.request().postDataJSON())
        return route.fulfill({ status: 201, json: { id: 'veh-1' } })
      })
      const dialog = await openQuickRegisterDialog(page, copy.intakeDashboard.quickRegister, values)

      const year = dialog.getByLabel(qr.year, { exact: true })
      await expect(year).toHaveValue('')
      await expect(year).toHaveAttribute('placeholder', qr.yearPlaceholder)
      await dialog.getByRole('button', { name: qr.register }).click()

      await expect(dialog.getByText(qr.yearRequired)).toBeVisible()
      expect(posts).toEqual([])
      await expectNoPageScroll(page)
      expect(problems, 'console, page and network errors').toEqual([])
      await testInfo.attach(`aut1947-year-required-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a year above next year is typed THEN it is refused with the range message', async ({ page }, testInfo) => {
      const posts: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) => {
        posts.push(route.request().postDataJSON())
        return route.fulfill({ status: 201, json: { id: 'veh-1' } })
      })
      const dialog = await openQuickRegisterDialog(page, copy.intakeDashboard.quickRegister, { ...values, [qr.year]: '2099' })
      await dialog.getByRole('button', { name: qr.register }).click()

      await expect(dialog.getByText(/1900/)).toBeVisible()
      expect(posts).toEqual([])
      await testInfo.attach(`aut1947-year-out-of-range-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a valid year is typed THEN it is sent as a number', async ({ page }, testInfo) => {
      let body: Record<string, unknown> | undefined
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) => {
        body = route.request().postDataJSON() as Record<string, unknown>
        return route.fulfill({ status: 201, json: { id: 'veh-1' } })
      })
      const dialog = await openQuickRegisterDialog(page, copy.intakeDashboard.quickRegister, { ...values, [qr.year]: '2018' })
      await dialog.getByRole('button', { name: qr.register }).click()

      await expect(page.getByText(qr.success)).toBeVisible()
      expect(body?.year).toBe(2018)
      await testInfo.attach(`aut1947-year-saved-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
