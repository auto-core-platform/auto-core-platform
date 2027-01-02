import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'

/** The definitions as the server holds them; both sessions read and change the same list. */
const definition = (entity: string, key: string, label: string) => ({
  id: `def-${key}`,
  entity,
  key,
  label,
  type: 'TEXT',
  options: null,
  purpose: 'Werkstattsteuerung',
  personal_data: false,
  retention_class: 'PARENT_OBJECT',
  archived: false,
  sort_order: 0,
  version: 1,
})

async function enableCustomFields(page: Page) {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/registration-intakes/availability'), (route) =>
    route.fulfill({ json: { available: false } }),
  )
  await page.addInitScript(() => {
    window.localStorage.setItem('acp:ui-language', 'de')
    window.localStorage.setItem('e2e-custom-fields-enabled', 'true')
  })
}

test.describe('Custom fields P1.5 (AUT-4284)', () => {
  test('WHEN a field is archived in another session THEN the open create dialog drops it, keeps the other input and saves (CF15, keyboard, tablet)', async ({ page, context }, testInfo) => {
    const definitions = [definition('VEHICLE', 'schluessel', 'Schlüsselnummer'), definition('VEHICLE', 'stellplatz', 'Stellplatz')]
    const posted: Record<string, unknown>[] = []
    await context.route(AutoCorePage.apiRouteMatcher('/api/custom-fields/definitions'), (route) => {
      const all = new URL(route.request().url()).searchParams.get('includeArchived') === 'true'
      return route.fulfill({ json: definitions.filter((field) => all || !field.archived) })
    })
    await context.route(/\/api\/custom-fields\/definitions\/def-[a-z]+$/, (route) => {
      const id = new URL(route.request().url()).pathname.split('/').pop()
      const field = definitions.find((entry) => entry.id === id)!
      Object.assign(field, route.request().postDataJSON(), { version: field.version + 1 })
      return route.fulfill({ json: field })
    })
    await context.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
      if (route.request().method() !== 'POST') {
        return route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 50 } } })
      }
      const body = route.request().postDataJSON() as { custom_fields?: Record<string, unknown> }
      posted.push(body)
      const gone = definitions.some((field) => field.archived && body.custom_fields?.[field.key] !== undefined)
      return gone
        ? route.fulfill({ status: 422, json: { statusCode: 422, code: 'CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED', message: 'archived' } })
        : route.fulfill({ status: 201, json: { id: 'rec-new', ...body } })
    })
    await context.route(AutoCorePage.apiRouteMatcher('/api/vehicles/capped-count'), (route) =>
      route.fulfill({ json: { count: 0, isCapped: false } }),
    )
    await context.route(/\/api\/custom-fields\/definitions\/def-[a-z]+\/usage$/, (route) => route.fulfill({ json: { count: 0, values: [] } }))
    await context.route(AutoCorePage.apiRouteMatcher('/api/vehicles/rec-new'), (route) =>
      route.fulfill({ json: { id: 'rec-new', ...posted.at(-1) } }),
    )
    await page.setViewportSize({ width: 768, height: 1024 })
    await enableCustomFields(page)

    await page.goto('/vehicles?action=vehicle.create')
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Marke').fill('VW')
    await dialog.getByLabel('Modell').fill('Golf')
    await dialog.getByLabel('Baujahr').fill('2021')
    const section = dialog.getByTestId('custom-fields-create-vehicle')
    await section.getByLabel('Schlüsselnummer').fill('K-4711')
    await section.getByLabel('Stellplatz').fill('B4')

    // The second session archives the key number while the dialog is open.
    const other = await context.newPage()
    await enableCustomFields(other)
    await other.goto('/settings/custom-fields')
    await other.getByRole('button', { name: 'Fahrzeuge', exact: true }).click()
    await other.getByRole('button', { name: 'Archivieren' }).first().click()
    await other.getByRole('alertdialog').getByRole('button', { name: 'Archivieren' }).click()
    await expect.poll(() => definitions[0].archived).toBe(true)
    await other.close()

    const submit = dialog.getByRole('button', { name: 'Fahrzeug anlegen' })
    await submit.press('Enter')
    await expect(section.getByLabel('Schlüsselnummer')).toHaveCount(0)
    await expect(section.getByLabel('Stellplatz')).toHaveValue('B4')
    await expect(dialog.getByLabel('Marke')).toHaveValue('VW')
    await section.scrollIntoViewIfNeeded()
    await testInfo.attach('custom-fields-archived-meanwhile-de-768', { body: await page.screenshot(), contentType: 'image/png' })

    await submit.press('Enter')
    await expect(dialog).toBeHidden()
    expect(posted.map((body) => body.custom_fields)).toEqual([{ schluessel: 'K-4711', stellplatz: 'B4' }, { stellplatz: 'B4' }])
  })

  test('WHEN an order field is edited with the keyboard on a phone THEN it is saved with the value it started from', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await enableCustomFields(page)
    await mockWorkshopOrderPage(page, 'wo-cf', 'WA-4284')
    let fields: Record<string, unknown> = { freigabe: 'offen' }
    let saved: unknown
    await page.route(AutoCorePage.apiRouteMatcher('/api/custom-fields/definitions'), (route) =>
      route.fulfill({ json: [definition('WORKSHOP_ORDER', 'freigabe', 'Freigabe Flotte')] }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-cf'), async (route) => {
      const response = createMockWorkshopOrder({ id: 'wo-cf', order_number: 'WA-4284', status: 'IN_PROGRESS' })
      if (route.request().method() === 'PATCH') {
        saved = route.request().postDataJSON()
        fields = { ...fields, ...(saved as { custom_fields: Record<string, unknown> }).custom_fields }
      }
      await route.fulfill({ json: { ...response, custom_fields: fields } })
    })

    await page.goto('/workshop/orders/wo-cf')
    const section = page.getByTestId('custom-fields-section-workshop_order')
    const value = section.getByRole('button', { name: 'offen' })
    await value.press('Enter')
    const input = section.getByRole('textbox', { name: 'Freigabe Flotte' })
    await expect(input).toBeFocused()
    await input.fill('erteilt')
    await input.press('Enter')
    await expect.poll(() => saved).toEqual({ custom_fields: { freigabe: 'erteilt' }, expectedCustomFields: { freigabe: 'offen' } })
    await expect(section.getByRole('button', { name: 'erteilt' })).toBeVisible()
    await section.scrollIntoViewIfNeeded()
    await testInfo.attach('custom-fields-order-saved-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN printing is switched on for a vehicle field with values THEN the dialog asks to keep or clear them (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await enableCustomFields(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/custom-fields/definitions'), (route) =>
      route.fulfill({ json: [definition('VEHICLE', 'stellplatz', 'Stellplatz')] }),
    )
    await page.route(/\/api\/custom-fields\/definitions\/def-stellplatz$/, (route) =>
      route.fulfill({ status: 422, json: { statusCode: 422, code: 'CUSTOM_FIELD_PRINT_CHOICE_REQUIRED', params: { count: 3 }, message: 'choose' } }),
    )

    await page.goto('/settings/custom-fields')
    await page.getByRole('button', { name: 'Fahrzeuge', exact: true }).click()
    await page.getByRole('button', { name: 'Bearbeiten' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Auf Rechnungen drucken').check()
    await dialog.getByRole('button', { name: 'Speichern' }).click()

    const question = dialog.getByRole('radio', { name: 'Werte behalten und drucken' })
    await expect(question).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Speichern' }).scrollIntoViewIfNeeded()
    await testInfo.attach('custom-field-print-choice-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

