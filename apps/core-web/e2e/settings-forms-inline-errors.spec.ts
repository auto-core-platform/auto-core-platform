import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { createMockAccountingProfile, createMockBay, createMockLegalEntity, createMockListResponse } from './utils/mock-factories'

/** AUT-2636: settings dialogs use noValidate, mark required fields with *, and show German inline errors. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const ERRORS = DE_SETTINGS.formErrors
const BRAND = DE_SETTINGS.brands.addDialog
const HOLIDAY = DE_SETTINGS.workshopHours.holidayDialog
const BAYS = DE_SETTINGS.bays
const INVITE = DE_SETTINGS.team.inviteDialog

const openingHours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, isClosed: weekday >= 6, openTime: '07:30', closeTime: '17:00' }))

/** True when the browser itself would show a validation bubble for any control in the dialog. */
async function nativeMessages(dialog: Locator): Promise<string[]> {
  return dialog.locator('input, select, textarea').evaluateAll((controls) =>
    controls.map((control) => (control as HTMLInputElement).validationMessage).filter(Boolean),
  )
}

async function afterContent(label: Locator): Promise<string> {
  return label.evaluate((element) => getComputedStyle(element, '::after').content)
}

async function attach(page: Page, testInfo: import('@playwright/test').TestInfo, name: string, width: number) {
  await testInfo.attach(`${name}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
}

async function mockHours(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(json({ timezone: 'Europe/Vienna', slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill(json([{ id: 'site-1', name: 'Wien', code: 'WIE' }])),
  )
}

for (const width of [1280, 375]) {
  test.describe(`AUT-2636 inline errors at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN the holiday dialog is submitted empty THEN German inline errors show at name and date and no browser bubble', async ({ page }, testInfo) => {
      await mockHours(page)
      await new AutoCorePage(page, '').navigate('/settings/hours')
      await page.getByRole('button', { name: DE_SETTINGS.workshopHours.holidays.createButton }).click()
      const dialog = page.getByRole('dialog', { name: HOLIDAY.createTitle })

      await dialog.getByRole('button', { name: HOLIDAY.create }).click()

      await expect(dialog.locator('#holiday-name-error')).toHaveText(HOLIDAY.toast.nameRequired)
      await expect(dialog.locator('#holiday-date-required')).toHaveText(HOLIDAY.toast.dateRequired)
      await expect(dialog.getByLabel(HOLIDAY.name)).toHaveAttribute('aria-invalid', 'true')
      expect(await nativeMessages(dialog)).toEqual([])
      expect(await afterContent(dialog.getByText(HOLIDAY.name, { exact: true }))).toContain('*')
      await attach(page, testInfo, 'holiday-dialog-empty-submit', width)

      await dialog.getByLabel(HOLIDAY.name).fill('Betriebsausflug')
      await expect(dialog.locator('#holiday-name-error')).toHaveCount(0)
      await expect(dialog.locator('#holiday-date-required')).toHaveText(HOLIDAY.toast.dateRequired)
      await attach(page, testInfo, 'holiday-dialog-name-fixed', width)
    })

    test('WHEN the bay dialog is submitted without a name THEN the inline error shows, it clears on typing, and nothing is posted', async ({ page }, testInfo) => {
      const posted: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), async (route) => {
        if (route.request().method() === 'POST') {
          posted.push(route.request().postDataJSON())
          return route.fulfill(json(createMockBay({ id: 'bay-new', name: 'Bühne 2' }), 201))
        }
        return route.fulfill(json(createMockListResponse([createMockBay({ id: 'bay-1', name: 'Bühne 1' })])))
      })
      await new AutoCorePage(page, DE_SETTINGS.tabs.bays).navigate('/settings/bays')
      await page.getByRole('button', { name: BAYS.createButton }).click()
      const dialog = page.getByRole('dialog', { name: BAYS.dialog.title })

      await dialog.getByRole('button', { name: BAYS.dialog.create }).click()

      await expect(dialog.locator('#bay-name-error')).toHaveText(BAYS.toast.nameRequired)
      expect(await nativeMessages(dialog)).toEqual([])
      expect(posted).toEqual([])
      await attach(page, testInfo, 'bay-dialog-empty-submit', width)

      await dialog.getByLabel(BAYS.dialog.name).fill('Bühne 2')
      await expect(dialog.locator('#bay-name-error')).toHaveCount(0)
    })

    test('WHEN a team invite has no or a broken email THEN the inline error names it and nothing is sent', async ({ page }, testInfo) => {
      let invites = 0
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
        route.request().method() === 'GET' ? route.fulfill(json(createMockListResponse([]))) : route.fallback(),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/invite'), (route) => {
        invites += 1
        return route.fulfill(json({}, 201))
      })
      await new AutoCorePage(page, '').navigate('/settings/team')
      await page.getByRole('button', { name: '+ Mitglied' }).click()
      const dialog = page.getByRole('dialog', { name: INVITE.title })

      await dialog.getByRole('button', { name: INVITE.submit }).click()
      await expect(dialog.locator('#team-invite-email-error')).toHaveText(ERRORS.emailRequired)
      expect(await nativeMessages(dialog)).toEqual([])
      await attach(page, testInfo, 'team-invite-email-required', width)

      await dialog.getByLabel(INVITE.email).fill('kein-mail')
      await dialog.getByRole('button', { name: INVITE.submit }).click()
      await expect(dialog.locator('#team-invite-email-error')).toHaveText(ERRORS.emailInvalid)
      expect(await nativeMessages(dialog)).toEqual([])
      expect(invites).toBe(0)
    })

    test('WHEN the brand dialog is opened THEN the name carries * and the optional logo URL carries neither * nor "(optional)"; an empty submit shows the inline error', async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
        route.request().method() === 'GET'
          ? route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 1 } }))
          : route.fallback(),
      )
      await new AutoCorePage(page, 'Brands').navigate('/settings/brands')
      await page.getByRole('button', { name: BRAND.trigger, exact: true }).click()
      const dialog = page.getByRole('dialog')

      const nameLabel = dialog.locator('label[for="name"]')
      const logoLabel = dialog.locator('label[for="logoUrl"]')
      expect(await afterContent(nameLabel)).toContain('*')
      expect(await afterContent(logoLabel)).not.toContain('*')
      await expect(logoLabel).not.toContainText('(optional)')
      await expect(logoLabel).toHaveText(BRAND.logoUrl)

      await dialog.getByRole('button', { name: BRAND.create }).click()
      await expect(dialog.locator('#brand-name-error')).toHaveText(ERRORS.nameRequired)
      expect(await nativeMessages(dialog)).toEqual([])
      await attach(page, testInfo, 'brand-dialog-empty-submit', width)
    })

    test('WHEN the Rechtsträger form opens THEN required fields carry * and no field carries "(optional)"; an empty create shows the inline error', async ({ page }, testInfo) => {
      const entity = createMockLegalEntity()
      let creates = 0
      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => {
        if (route.request().method() === 'POST') {
          creates += 1
          return route.fulfill(json(entity, 201))
        }
        return route.fulfill(json([entity]))
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`), (route) =>
        route.fulfill(json(createMockAccountingProfile({ legal_entity_id: entity.id, tenant_id: entity.tenant_id }))),
      )
      await new AutoCorePage(page, 'Legal Entity').navigate('/settings/legal-entities')
      const fields = DE_SETTINGS.legalEntities.seller.fields

      expect(await afterContent(page.locator('label[for="seller-name"]'))).toContain('*')
      expect(await afterContent(page.locator('label[for="seller-payment-days"]'))).toContain('*')
      expect(await afterContent(page.locator('label[for="seller-iban"]'))).not.toContain('*')
      await expect(page.locator('label[for="seller-iban"]')).toHaveText(fields.iban)
      await expect(page.getByText('(optional)')).toHaveCount(0)
      expect(await nativeMessages(page.locator('main'))).toEqual([])
      await page.locator('label[for="seller-iban"]').scrollIntoViewIfNeeded()
      await expect(page.locator('label[for="seller-iban"]')).toBeInViewport()
      await attach(page, testInfo, 'legal-entity-bank-fields-no-optional', width)
      await page.locator('label[for="seller-payment-days"]').scrollIntoViewIfNeeded()
      await expect(page.locator('label[for="seller-payment-days"]')).toBeInViewport()
      await attach(page, testInfo, 'legal-entity-required-markers', width)

      await page.getByRole('button', { name: DE_SETTINGS.legalEntities.create.submit }).click()
      await expect(page.locator('#legal-entity-name-error')).toHaveText(ERRORS.nameRequired)
      expect(creates).toBe(0)
      await attach(page, testInfo, 'legal-entity-create-empty-name', width)
    })

    test('WHEN the Lagerort form is empty THEN the button is disabled and names what is missing; a parent-less shelf says what is missing under the button', async ({ page }, testInfo) => {
      await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
      await mockSettingsBootstrap(page)
      let writes = 0
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) => route.fulfill({ json: [] }))
      await page.route(/\/api\/inventory\/locations(\/[^/?]+)?(\?.*)?$/, (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: [] })
        writes += 1
        return route.fulfill({ status: 500, json: {} })
      })
      await new AutoCorePage(page, 'Lagerorte').navigate('/settings/locations')
      await waitForDeNamespace(page, 'settings')
      const form = DE_SETTINGS.storageLocations.form

      // AUT-2565: an empty form cannot be submitted; the reason under the button names what is missing.
      await expect(page.getByRole('button', { name: form.submit })).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(ERRORS.missing.replace('{{fields}}', `${form.name}, ${form.codeShort}`))
      expect(writes).toBe(0)
      expect(await nativeMessages(page.locator('form').first())).toEqual([])
      await attach(page, testInfo, 'location-empty-submit', width)

      await page.getByLabel(form.name).fill('Regal 1')
      await page.getByLabel(form.code, { exact: true }).fill('R-1')

      await page.getByRole('combobox', { name: form.type }).click()
      await page.getByRole('option', { name: DE_SETTINGS.storageLocations.types.shelf }).click()
      await expect(page.getByTestId('disabled-reason')).toHaveText(ERRORS.missing.replace('{{fields}}', form.parent))
      await expect(page.getByRole('button', { name: form.submit })).toBeDisabled()
      await page.getByTestId('disabled-reason').scrollIntoViewIfNeeded()
      await page.evaluate(() => window.scrollBy(0, 120))
      await expect(page.getByTestId('disabled-reason')).toBeInViewport()
      await attach(page, testInfo, 'location-parent-missing-reason', width)
    })

    test('WHEN the Standort dialog is submitted empty THEN code and name show the inline error, no bubble, nothing is posted', async ({ page }, testInfo) => {
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ADMIN'))
      let posts = 0
      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
        route.fulfill(json([createMockLegalEntity()])),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => {
        if (route.request().method() === 'POST') {
          posts += 1
          return route.fulfill(json({}, 201))
        }
        return route.fulfill(json([]))
      })
      await new AutoCorePage(page, '').navigate('/settings/sites')
      await page.getByRole('button', { name: DE_SETTINGS.sites.createButton }).click()
      const dialog = page.getByRole('dialog', { name: DE_SETTINGS.sites.dialog.createTitle })

      await dialog.getByRole('button', { name: DE_SETTINGS.sites.dialog.create }).click()

      await expect(dialog.locator('#site-code-error')).toHaveText(ERRORS.required)
      await expect(dialog.locator('#site-name-error')).toHaveText(ERRORS.required)
      expect(await nativeMessages(dialog)).toEqual([])
      expect(posts).toBe(0)
      await attach(page, testInfo, 'site-dialog-empty-submit', width)

      await dialog.getByLabel(DE_SETTINGS.sites.dialog.name).fill('Graz')
      await expect(dialog.locator('#site-name-error')).toHaveCount(0)
    })

    test('WHEN the brand create button is double-clicked THEN exactly one request is sent', async ({ page }, testInfo) => {
      let posts = 0
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
        if (route.request().method() === 'POST') {
          posts += 1
          await new Promise((resolve) => setTimeout(resolve, 400))
          return route.fulfill(json({ id: 9, name: 'Seat', isVehicleMake: true, isPartManufacturer: false, logoUrl: null }, 201))
        }
        return route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 1 } }))
      })
      await new AutoCorePage(page, 'Brands').navigate('/settings/brands')
      await page.getByRole('button', { name: BRAND.trigger, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel(BRAND.name, { exact: true }).fill('Seat')
      await dialog.getByRole('checkbox', { name: BRAND.vehicleMake }).click()

      await dialog.getByRole('button', { name: BRAND.create }).dblclick()

      await expect(dialog).toBeHidden()
      expect(posts).toBe(1)
      await attach(page, testInfo, 'brand-create-double-click-single-request', width)
    })
  })
}
