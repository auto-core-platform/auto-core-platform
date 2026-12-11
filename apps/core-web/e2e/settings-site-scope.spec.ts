import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

const SITES = [
  { id: 'site-wien', code: 'WIEN', name: 'Wien Werkstatt', legalEntityId: 'le-1' },
  { id: 'e2e-site-id', code: 'GRAZ', name: 'Graz Workshop', legalEntityId: 'le-1' },
]

const SETTINGS = {
  timezone: 'Europe/Vienna',
  slotMinutes: 15,
  holidayCountryIso: 'AT',
  holidaySubdivisionCode: null,
  openingHours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    isClosed: weekday === 7,
    openTime: '06:00',
    closeTime: '15:00',
  })),
}

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

async function mockSetupApis(page: Page, copyStatus = 200) {
  const copies = { hours: [] as unknown[], holidays: [] as unknown[] }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json(SITES)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) => route.fulfill(json(SETTINGS)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings/copy-from-site'), (route) => {
    copies.hours.push(route.request().postDataJSON())
    return route.fulfill(
      copyStatus === 200 ? json({ ...SETTINGS, slotMinutes: 30 }) : json({ message: 'Forbidden' }, copyStatus),
    )
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/copy-from-site'), (route) => {
    copies.holidays.push(route.request().postDataJSON())
    return route.fulfill(
      copyStatus === 200 ? json({ copied: 3, skipped: 1 }) : json({ message: 'Forbidden' }, copyStatus),
    )
  })
  return copies
}

async function chooseSource(page: Page) {
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: deSettings.copyFromSite.sourceLabel }).click()
  await page.getByRole('option', { name: 'Wien Werkstatt' }).click()
  return dialog
}

for (const viewport of [
  { width: 375, height: 900 },
  { width: 1280, height: 900 },
]) {
  test.describe(`AUT-2155: Standortbezug der Einstellungen at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('WHEN the hours page opens THEN it names the active site Graz Workshop', async ({ page }, testInfo) => {
      await mockSetupApis(page)
      await new AutoCorePage(page, '').navigate('/settings/hours')

      const note = page.getByTestId('settings-scope-note')
      await expect(note).toContainText(deSettings.scopeNote.site)
      await expect(note.getByRole('combobox', { name: deSettings.scopeNote.switchAria })).toContainText('Graz Workshop')
      await testInfo.attach(`settings-hours-site-note-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the brands page opens THEN it says it applies to all sites', async ({ page }, testInfo) => {
      await mockSetupApis(page)
      await new AutoCorePage(page, '').navigate('/settings/brands')

      await expect(page.getByTestId('settings-scope-note')).toHaveText(deSettings.scopeNote.tenant)
      await testInfo.attach(`settings-brands-all-sites-note-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN opening hours are copied from Wien THEN the request names the source site and a toast confirms', async ({ page }, testInfo) => {
      const copies = await mockSetupApis(page)
      await new AutoCorePage(page, '').navigate('/settings/hours')

      await page.getByRole('button', { name: deSettings.copyFromSite.button }).first().click()
      const dialog = await chooseSource(page)
      await expect(dialog.getByText(deSettings.copyFromSite.hours.title)).toBeVisible()
      await testInfo.attach(`copy-hours-dialog-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const confirm = dialog.getByRole('button', { name: deSettings.copyFromSite.confirm })
      expect((await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 32)
      await confirm.click()

      await expect.poll(() => copies.hours).toEqual([{ sourceSiteId: 'site-wien' }])
      await expect(page.getByText('Öffnungszeiten von Wien Werkstatt übernommen')).toBeVisible()
      await expect(page.locator('#workshop-slot-minutes')).toContainText(deSettings.workshopHours.slotMinutesOption.replace('{{minutes}}', '30'))
      await testInfo.attach(`copy-hours-done-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN holidays are copied from Wien THEN copied and skipped days are reported', async ({ page }, testInfo) => {
      const copies = await mockSetupApis(page)
      await new AutoCorePage(page, '').navigate('/settings/hours')

      await page.getByRole('button', { name: deSettings.copyFromSite.button }).last().click()
      const dialog = await chooseSource(page)
      await dialog.getByRole('button', { name: deSettings.copyFromSite.confirm }).click()

      await expect.poll(() => copies.holidays).toEqual([{ sourceSiteId: 'site-wien' }])
      await expect(page.getByText('3 Feiertage von Wien Werkstatt übernommen (1 übersprungen)')).toBeVisible()
      await testInfo.attach(`copy-holidays-done-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the API rejects the copy THEN an error toast shows and the dialog stays open', async ({ page }, testInfo) => {
      await mockSetupApis(page, 403)
      await new AutoCorePage(page, '').navigate('/settings/hours')

      await page.getByRole('button', { name: deSettings.copyFromSite.button }).last().click()
      const dialog = await chooseSource(page)
      await dialog.getByRole('button', { name: deSettings.copyFromSite.confirm }).click()

      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
      await expect(dialog).toBeVisible()
      await testInfo.attach(`copy-holidays-error-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test('WHEN the tenant has a single site THEN no copy action is offered', async ({ page }, testInfo) => {
  await mockSetupApis(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([SITES[1]])))
  await new AutoCorePage(page, '').navigate('/settings/hours')

  await expect(page.getByTestId('settings-scope-note')).toContainText('Graz Workshop')
  await expect(page.getByRole('button', { name: deSettings.copyFromSite.button })).toHaveCount(0)
  await testInfo.attach('settings-hours-single-site-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
