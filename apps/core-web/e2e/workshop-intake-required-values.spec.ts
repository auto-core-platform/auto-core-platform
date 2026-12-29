import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const oi = deWorkshop.orderIntake

/** AUT-2464: the intake dialog names why "Auftrag anlegen" is disabled and refuses out-of-range km and fuel. */
const VEHICLE = {
  id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-2464',
  customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
}
const PERMISSIONS = ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create']

async function mockIntakeApi(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), PERMISSIONS)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
    route.fulfill({ json: { data: { vehicles: [VEHICLE], customers: [] } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) => route.fulfill({ json: VEHICLE }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-1'), (route) => route.fulfill({ json: { id: 'cus-1', phone: null } }))
  await page.route(/\/api\/vehicles\/veh-1\/notices/, (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { data: [], total: 0, page: 1, pageSize: 50 } })
      : route.fallback(),
  )
  await mockEmptyLastOdometer(page)
}

async function openDialog(page: Page, viewport = { width: 1280, height: 900 }) {
  await mockIntakeApi(page, viewport)
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Skoda')
  await page.getByRole('button', { name: 'Annehmen', exact: true }).click()
}

test.describe('AUT-2464: Auftrag anlegen nennt den Grund', () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 800 }]) {
    test(`WHEN Tankfüllung is empty THEN the button is disabled with a visible reason (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openDialog(page, viewport)
      const dialog = page.getByRole('dialog')
      const create = dialog.getByRole('button', { name: 'Auftrag anlegen', exact: true })
      await expect(dialog.getByText('Kunde: Anna Muster')).toBeVisible()
      await expect(create).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(
        oi.blocked.customerFields.replace('{{fields}}', `${oi.odometerPlaceholder}, ${oi.fuelPlaceholder}`),
      )
      await create.scrollIntoViewIfNeeded()
      await testInfo.attach(`intake-disabled-reason-km-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByLabel('Kilometerstand (km)', { exact: true }).fill('84500')
      await expect(page.getByTestId('disabled-reason')).toHaveText('Tankfüllung (%) eingeben')
      await expect(create).toBeDisabled()
      await create.scrollIntoViewIfNeeded()
      await testInfo.attach(`intake-disabled-reason-fuel-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByLabel('Tankfüllung (%)', { exact: true }).fill('50')
      await expect(create).toBeEnabled()
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await testInfo.attach(`intake-enabled-no-reason-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 800 }]) {
    test(`AUT-3920: WHEN the dialog is closed and reopened THEN Tankfüllung is empty and one tap sets it (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openDialog(page, viewport)
      const dialog = page.getByRole('dialog')
      const fuel = dialog.getByLabel('Tankfüllung (%)', { exact: true })
      await fuel.fill('75')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Verwerfen', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      await page.getByRole('button', { name: 'Annehmen', exact: true }).click()
      await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('84500')
      await expect(fuel).toHaveValue('')
      await expect(page.getByTestId('disabled-reason')).toHaveText('Tankfüllung (%) eingeben')
      await page.getByTestId('disabled-reason').scrollIntoViewIfNeeded()
      await fuel.scrollIntoViewIfNeeded()
      await testInfo.attach(`intake-reopened-fuel-empty-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      const half = dialog.getByRole('radiogroup', { name: 'Tankfüllung Schnellwahl' }).getByRole('radio', { name: '½' })
      await half.click()
      await expect(fuel).toHaveValue('50')
      await expect(half).toHaveAttribute('data-state', 'on')
      const box = await half.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(44)
      expect(box?.height).toBeGreaterThanOrEqual(44)
      await expect(dialog.getByRole('button', { name: 'Auftrag anlegen', exact: true })).toBeEnabled()
      await half.scrollIntoViewIfNeeded()
      await testInfo.attach(`intake-fuel-quick-pick-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN a filled intake is closed THEN it asks and "Weiter bearbeiten" keeps the input (375px)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openDialog(page, { width: 375, height: 800 })
    const dialog = page.getByRole('dialog')
    const km = dialog.getByLabel('Kilometerstand (km)', { exact: true })
    await km.fill('84500')
    const confirm = page.getByRole('alertdialog', { name: 'Eingaben verwerfen?' })

    // The dialog is full screen on a phone, so there is no "outside" to click here.
    await page.keyboard.press('Escape')
    await expect(confirm).toBeVisible()
    await testInfo.attach('intake-discard-question-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.getByRole('button', { name: 'Weiter bearbeiten' }).click()
    await expect(km).toHaveValue('84500')
    await expect(km).toBeFocused()
    await expect(confirm).toHaveCount(0)

    await page.setViewportSize({ width: 1280, height: 900 })
    // The dialog glides to the centre after the resize; only then is (5, 5) outside of it.
    await expect.poll(async () => (await dialog.boundingBox())!.x).toBeGreaterThan(100)
    await page.mouse.click(5, 5)
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Weiter bearbeiten' }).click()
    await expect(km).toHaveValue('84500')
    expect(errors).toEqual([])
  })

  test('WHEN Tankfüllung is 999 or km is negative THEN the field names the problem and nothing is sent', async ({ page }, testInfo) => {
    let sent = 0
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      sent += 1
      return route.fulfill({ status: 201, json: { id: 'o-1', order_number: 'WO-1', tasks: [] } })
    })
    await openDialog(page)
    const fuel = page.getByLabel('Tankfüllung (%)', { exact: true })
    const km = page.getByLabel('Kilometerstand (km)', { exact: true })
    const create = page.getByRole('dialog').getByRole('button', { name: 'Auftrag anlegen', exact: true })
    await fuel.fill('50')
    await km.fill('-5')
    await expect(page.getByText('Kilometerstand darf nicht negativ sein')).toBeVisible()
    await expect(page.getByTestId('disabled-reason')).toHaveText('Kilometerstand prüfen')
    await testInfo.attach('intake-odometer-negative-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await km.fill('84500')
    await fuel.fill('999')
    await expect(page.getByText('Tankfüllung muss zwischen 0 und 100 % liegen')).toBeVisible()
    await expect(page.getByTestId('disabled-reason')).toHaveText('Tankfüllung 0–100 %')
    await expect(fuel).toHaveValue('999')
    await expect(create).toBeDisabled()
    await testInfo.attach('intake-fuel-out-of-range-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await create.click({ force: true })
    await fuel.press('Enter')
    expect(sent).toBe(0)
  })

  test('WHEN the §57a create dialog opens from the list THEN km and fuel are not asked and the order can be created', async ({ page }, testInfo) => {
    await mockIntakeApi(page, { width: 1280, height: 900 })
    // The list needs the §57a rights; the default e2e access has them.
    await page.addInitScript(() => window.localStorage.removeItem('e2e-permissions-override'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) =>
      route.fulfill({
        json: {
          data: [{
            id: 'veh-1', make: 'Skoda', model: 'Octavia', plate: 'W-2464',
            customer: { first_name: 'Anna', last_name: 'Muster', type: 'PRIVATE' },
            pickerl_due: { status: 'OVERDUE', due_month: '2025-01', warnings: [] },
          }],
          meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
        },
      }),
    )
    await page.goto('/vehicles/pickerl-due')
    await page.getByRole('button', { name: '§57a-Auftrag anlegen' }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: '§57a-Auftrag anlegen' })).toBeEnabled()
    await expect(dialog.getByLabel('Kilometerstand (km)', { exact: true })).toHaveCount(0)
    await expect(dialog.getByLabel('Tankfüllung (%)', { exact: true })).toHaveCount(0)
    await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach('intake-pickerl-no-km-fuel-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
