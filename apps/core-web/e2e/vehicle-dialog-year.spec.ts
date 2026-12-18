import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/** AUT-1750: "Fahrzeug anlegen" starts with an empty, marked build year that follows the first registration. */
const LANGUAGES = [
  ['de', deVehicles, 'Erstzulassung'],
  ['en', enVehicles, 'First registration date'],
] as const

test.use({ viewport: { width: 375, height: 812 } })

async function openDialog(page: Page, language: 'de' | 'en', addLabel: string) {
  await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await mockCursorList(page, { path: '/api/vehicles', rows: [] })
  await new AutoCorePage(page, '').navigate('/vehicles')
  await page.getByRole('button', { name: addLabel, exact: true }).click()
  return page.getByRole('dialog')
}

for (const [language, copy, registrationLabel] of LANGUAGES) {
  test.describe(`Vehicle dialog build year (${language})`, () => {
    test('WHEN the dialog opens THEN the year is empty without a hint, and saving without it is refused', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
        if (route.request().method() === 'POST') posts.push(route.request().postDataJSON())
        return route.fallback()
      })
      const dialog = await openDialog(page, language, copy.list.addVehicle)
      await dialog.getByRole('textbox', { name: copy.dialog.make }).fill('Opel')
      await dialog.getByRole('textbox', { name: copy.dialog.model }).fill('Corsa')

      const year = dialog.getByRole('spinbutton', { name: copy.dialog.year })
      await expect(year).toHaveValue('')
      await expect(dialog.getByText(/Erstzulassung, falls|first registration if entered/i)).toHaveCount(0)
      await expect(year).toHaveAttribute('aria-required', 'true')
      await testInfo.attach(`aut1750-year-empty-hint-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: copy.dialog.create }).click()
      await expect(dialog.getByText(copy.dialog.yearRequired)).toBeVisible()
      expect(posts).toEqual([])
      await testInfo.attach(`aut1750-year-required-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
    })

    test('WHEN the dialog opens at 1280px THEN the year keeps its marker and shows no hint (AUT-2629)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      const dialog = await openDialog(page, language, copy.list.addVehicle)
      const year = dialog.getByRole('spinbutton', { name: copy.dialog.year })
      await expect(year).toHaveValue('')
      await expect(year).toHaveAttribute('aria-required', 'true')
      await expect(dialog.getByText(/Erstzulassung, falls|first registration if entered/i)).toHaveCount(0)
      await testInfo.attach(`aut2629-year-no-hint-${language}-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a year above next year is typed THEN it is refused with the range message', async ({ page }, testInfo) => {
      const dialog = await openDialog(page, language, copy.list.addVehicle)
      await dialog.getByRole('textbox', { name: copy.dialog.make }).fill('Neg')
      await dialog.getByRole('textbox', { name: copy.dialog.model }).fill('Y2099')
      await dialog.getByRole('spinbutton', { name: copy.dialog.year }).fill('2099')
      await dialog.getByRole('button', { name: copy.dialog.create }).click()
      await expect(dialog.getByText(/^(Baujahr zwischen|Enter a year between) 1900/)).toBeVisible()
      await testInfo.attach(`aut1750-year-out-of-range-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    if (language !== 'en') {
      test('WHEN the first registration is entered THEN the year is suggested and a typed year stays', async ({ page }, testInfo) => {
        const dialog = await openDialog(page, language, copy.list.addVehicle)
        const year = dialog.getByRole('spinbutton', { name: copy.dialog.year })
        const registration = dialog.getByRole('textbox', { name: registrationLabel })
        await dialog.getByRole('button', { name: copy.dialog.moreDetails }).click()
        await registration.scrollIntoViewIfNeeded()
        await registration.fill('17.05.2019')
        await expect(year).toHaveValue('2019')
        await year.scrollIntoViewIfNeeded()
        await testInfo.attach(`aut1750-year-suggested-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
  
        await year.fill('2018')
        await registration.fill('01.03.2020')
        await expect(year).toHaveValue('2018')
        await testInfo.attach(`aut1750-year-typed-kept-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  })
}

