import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-2574: an impossible hire date in the create dialog is refused at the field; nothing is sent (synthetic data). */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const emptyPage = { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } }

for (const width of [375, 1280]) {
  test(`AUT-2574: WHEN the hire date is 99.99.2026 THEN the field refuses it and no employee is sent (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const posts: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) => route.fulfill(json(emptyPage)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => {
      if (route.request().method() === 'POST') posts.push(route.request().url())
      return route.fulfill(json(emptyPage))
    })
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
    }
    await new AutoCorePage(page, '').navigate('/hr/employees')

    await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill('Test Eintritt')
    const hireDate = dialog.getByLabel('Eintrittsdatum')
    await hireDate.fill('99.99.2026')
    await dialog.getByRole('button', { name: 'Anlegen' }).click()

    await expect(hireDate).toBeFocused()
    expect(await hireDate.evaluate((input: HTMLInputElement) => input.validationMessage)).toBe(
      'Bitte ein gültiges Datum im Format TT.MM.JJJJ eingeben.',
    )
    expect(posts).toEqual([])
    await expect(dialog.getByRole('heading', { name: 'Mitarbeiter anlegen' })).toBeVisible()
    await testInfo.attach(`hr-employee-create-invalid-hire-date-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
