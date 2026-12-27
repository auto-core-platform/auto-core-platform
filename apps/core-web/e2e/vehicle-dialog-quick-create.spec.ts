import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_CUSTOMERS } from './helpers/de-customers'
import { DE_COMMON } from './helpers/de-common'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { e2eCappedCountBody } from './utils/cursor-list-mock'
import { createMockListResponse, createMockVehicleListItem } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import { VEHICLE_REGULATORY_FIELDS, VEHICLE_REGULATORY_SECTION } from '../src/components/vehicles/vehicle-regulatory-copy'

const FIELD = {
  firstRegistration: VEHICLE_REGULATORY_FIELDS.firstRegistrationDate.de,
  co2Wltp: VEHICLE_REGULATORY_FIELDS.co2Wltp.de,
  co2Nedc: VEHICLE_REGULATORY_FIELDS.co2Nedc.de,
  typenschein: VEHICLE_REGULATORY_FIELDS.typenscheinNo.de,
  section: VEHICLE_REGULATORY_SECTION.de,
}

/** AUT-1764: the create dialog shows only core fields; the rest sits under "Weitere Angaben". */
const ok = (body: unknown) => (route: { fulfill: (o: object) => Promise<void> }) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openCreateDialog(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), ok([]))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), ok({ data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/capped-count'), ok(e2eCappedCountBody(0)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
    if (route.request().method() === 'POST') return route.fulfill({ status: 201, contentType: 'application/json', body: '{"id":"x"}' })
    return ok(createMockListResponse([]))(route)
  })
  const corePage = new AutoCorePage(page, DE_VEHICLES.list.addVehicle)
  await corePage.navigate('/vehicles')
  await corePage.createButton.click()
  const dialog = page.getByRole('dialog', { name: DE_VEHICLES.dialog.addTitle })
  await expect(dialog).toBeVisible()
  return dialog
}

test.describe('Vehicle create dialog, quick create (AUT-1764)', () => {
  test.use({ viewport: { width: 768, height: 1024 } })

  test('WHEN the dialog opens THEN only core fields show, in order, without scrolling; "Weitere Angaben" opens the rest', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const dialog = await openCreateDialog(page)

    const labels = [DE_VEHICLES.dialog.plate, DE_VEHICLES.dialog.vin, DE_VEHICLES.dialog.make, DE_VEHICLES.dialog.model, DE_VEHICLES.dialog.year]
    const tops: number[] = []
    for (const label of labels) {
      const box = await dialog.getByLabel(label, { exact: false }).first().boundingBox()
      tops.push(box?.y ?? -1)
    }
    expect(tops.every((top, index) => index === 0 || top >= tops[index - 1])).toBe(true)
    await expect(dialog.getByLabel(FIELD.firstRegistration, { exact: true })).toBeHidden()
    await expect(dialog.getByText(FIELD.section)).toBeHidden()
    const scrolls = await dialog.locator('.dialog-body').evaluate((node) => node.scrollHeight > node.clientHeight + 1)
    expect(scrolls).toBe(false)
    await testInfo.attach('aut1764-create-core-fields-de-768', { body: await page.screenshot(), contentType: 'image/png' })

    const toggle = dialog.getByRole('button', { name: DE_VEHICLES.dialog.moreDetails })
    expect((await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await toggle.click()
    await expect(dialog.getByLabel(FIELD.firstRegistration, { exact: true })).toBeVisible()
    await expect(dialog.getByLabel(FIELD.co2Wltp)).toBeVisible()
    await testInfo.attach('aut1764-create-more-details-open-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN required fields are empty THEN German errors show at the fields and nothing is sent', async ({ page }, testInfo) => {
    const dialog = await openCreateDialog(page)
    let posts = 0
    page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/vehicles')) posts += 1 })

    for (const label of [DE_VEHICLES.dialog.make, DE_VEHICLES.dialog.model]) {
      await expect(dialog.getByLabel(label, { exact: false }).first()).toHaveAttribute('aria-required', 'true')
    }
    // AUT-2836: the build year of a new vehicle may stay empty.
    await expect(dialog.getByLabel(DE_VEHICLES.dialog.year)).toHaveAttribute('aria-required', 'false')
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()

    await expect(dialog.getByText(DE_VEHICLES.dialog.makeRequired)).toBeVisible()
    await expect(dialog.getByText(DE_VEHICLES.dialog.modelRequired)).toBeVisible()
    await expect(dialog.getByText(DE_VEHICLES.dialog.yearRequired)).toHaveCount(0)
    expect(posts).toBe(0)
    await testInfo.attach('aut1764-create-required-errors-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the core fields are filled THEN the vehicle is created with the minimum clicks', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const dialog = await openCreateDialog(page)
    let body: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      body = route.request().postDataJSON() as Record<string, unknown>
      return route.fulfill({ status: 201, contentType: 'application/json', body: '{"id":"x"}' })
    })
    // After a create the app opens the new vehicle; answer its detail requests so no network error is counted.
    const created = { ...createMockVehicleListItem({ make: 'Skoda', model: 'Octavia', year: 2021 }), id: 'x', sales_orders: [], workshop_orders: [], invoices: [], customer: null }
    await page.route(/\/api\/vehicles\/x\/.+/, ok([]))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/x'), ok(created))
    await dialog.getByLabel(DE_VEHICLES.dialog.plate).fill('W-1764')
    await dialog.getByLabel(DE_VEHICLES.dialog.make).fill('Skoda')
    await dialog.getByLabel(DE_VEHICLES.dialog.model).fill('Octavia')
    await expect(dialog.getByLabel(DE_VEHICLES.dialog.model)).toHaveValue('Octavia')
    await dialog.getByLabel(DE_VEHICLES.dialog.year).fill('2021')
    await testInfo.attach('aut1764-create-minimum-filled-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()
    await expect(dialog).toBeHidden()
    await expect.poll(() => body?.make).toBe('Skoda')
    expect(body?.plate).toBe('W-1764')
    expect(errors).toEqual([])
  })

  test('WHEN a second vehicle is created after one with extra fields THEN the hidden extra values are not carried over', async ({ page }, testInfo) => {
    const dialog = await openCreateDialog(page)
    const bodies: Record<string, unknown>[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      bodies.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 201, contentType: 'application/json', body: '{"id":"x"}' })
    })
    await dialog.getByLabel(DE_VEHICLES.dialog.make).fill('Skoda')
    await dialog.getByLabel(DE_VEHICLES.dialog.model).fill('Octavia')
    await dialog.getByLabel(DE_VEHICLES.dialog.year).fill('2021')
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.moreDetails }).click()
    await dialog.getByLabel(FIELD.typenschein).fill('TS-1')
    await dialog.getByLabel(FIELD.co2Wltp).fill('118')
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()
    await expect(dialog).toBeHidden()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]?.typenschein_no).toBe('TS-1')

    await page.getByRole('button', { name: DE_VEHICLES.list.addVehicle, exact: true }).click()
    const second = page.getByRole('dialog', { name: DE_VEHICLES.dialog.addTitle })
    await second.getByLabel(DE_VEHICLES.dialog.make).fill('VW')
    await second.getByLabel(DE_VEHICLES.dialog.model).fill('Golf')
    await second.getByLabel(DE_VEHICLES.dialog.year).fill('2019')
    await expect(second.getByLabel(FIELD.typenschein)).toBeHidden()
    await testInfo.attach('aut1764-create-second-vehicle-clean-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    await second.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()
    await expect.poll(() => bodies.length).toBe(2)
    expect(bodies[1]?.typenschein_no ?? null).toBeNull()
    expect(bodies[1]?.co2_wltp_g_km ?? null).toBeNull()
  })

  test('WHEN CO₂ or the year is invalid THEN the message shows at the field, the section opens and nothing is sent', async ({ page }, testInfo) => {
    const dialog = await openCreateDialog(page)
    let posts = 0
    page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/vehicles')) posts += 1 })
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.moreDetails }).click()
    await dialog.getByLabel(FIELD.co2Wltp).fill('700')
    await dialog.getByLabel(FIELD.co2Nedc).fill('-5')
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.moreDetails }).click()
    await expect(dialog.getByLabel(FIELD.co2Wltp)).toBeHidden()
    await dialog.getByLabel(DE_VEHICLES.dialog.make).fill('Skoda')
    await dialog.getByLabel(DE_VEHICLES.dialog.model).fill('Octavia')
    for (const year of ['2020.5', '1800']) {
      await dialog.getByLabel(DE_VEHICLES.dialog.year).fill(year)
      await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()
      await expect(dialog.getByText(/^Baujahr zwischen 1900 und \d{4} angeben$/)).toBeVisible()
    }
    await dialog.getByLabel(DE_VEHICLES.dialog.year).fill('2020')
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()
    await expect(dialog.getByLabel(FIELD.co2Wltp)).toBeVisible()
    await expect(dialog.getByText(DE_VEHICLES.dialog.co2OutOfRange)).toHaveCount(2)
    expect(posts).toBe(0)
    await testInfo.attach('aut1764-create-co2-range-errors-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Vehicle create dialog, new holder (AUT-3643)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the holder is new THEN they are created on top of the dialog and the vehicle input stays', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const customer = { id: 'cust-new', type: 'PRIVATE', first_name: 'Gina', last_name: 'Ganzneu' }
    await page.route(AutoCorePage.apiRouteMatcher('/api/labor/price-groups'), ok({ data: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-price-groups'), ok([]))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/duplicate-check'), ok({ data: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => {
      if (route.request().method() === 'POST') return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(customer) })
      return ok(createMockListResponse([]))(route)
    })
    const dialog = await openCreateDialog(page)
    let vehiclePosts = 0
    page.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/api/vehicles')) vehiclePosts += 1 })
    await dialog.getByLabel(DE_VEHICLES.dialog.make).fill('Skoda')

    const holder = dialog.getByRole('combobox').first()
    await holder.click()
    await page.getByPlaceholder(DE_CUSTOMERS.search.searchPlaceholder).fill('Ganzneu')
    await page.getByRole('option', { name: DE_CUSTOMERS.search.create.replace('{{name}}', 'Ganzneu') }).click()

    const customerDialog = page.getByRole('dialog', { name: DE_CUSTOMERS.dialog.addTitle })
    await expect(customerDialog.getByLabel(DE_CUSTOMERS.dialog.lastName)).toHaveValue('Ganzneu')
    await customerDialog.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Gina')
    await customerDialog.getByLabel(DE_CUSTOMERS.dialog.phone).fill('0664 1234567')
    await customerDialog.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer, exact: true }).click()

    await expect(customerDialog).toBeHidden()
    await expect(holder).toContainText('Gina Ganzneu')
    await expect(dialog.getByLabel(DE_VEHICLES.dialog.make)).toHaveValue('Skoda')
    await testInfo.attach('aut3643-vehicle-new-holder-picked-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await expect.poll(() => vehiclePosts).toBe(0)
    expect(errors).toEqual([])
  })
})

test.describe('Vehicle edit dialog, extra fields (AUT-1764)', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  async function openEdit(page: Page, extra: Record<string, unknown>) {
    const vehicle = { ...createMockVehicleListItem({ make: 'VW', model: 'Golf', year: 2021 }), ...extra, sales_orders: [], workshop_orders: [], invoices: [], customer: null }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), ok(vehicle))
    await page.goto(`/vehicles/${vehicle.id}`)
    await page.getByRole('button', { name: DE_VEHICLES.detail.editVehicle }).click()
    const dialog = page.getByRole('dialog', { name: DE_VEHICLES.dialog.editTitle })
    await expect(dialog).toBeVisible()
    return dialog
  }

  test('WHEN an extra field is filled THEN the edit dialog opens with "Weitere Angaben" expanded', async ({ page }, testInfo) => {
    const dialog = await openEdit(page, { engine_code: null, typenschein_no: 'TS-PW-1', co2_wltp_g_km: 118 })
    await expect(dialog.getByLabel(FIELD.typenschein)).toHaveValue('TS-PW-1')
    await testInfo.attach('aut1764-edit-extra-filled-open-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN extra values are typed and cancelled THEN a later save does not send them', async ({ page }, testInfo) => {
    const dialog = await openEdit(page, { engine_code: null, first_registration_date: null, co2_wltp_g_km: null, co2_nedc_g_km: null, typenschein_no: null, nova_class: null, emission_class: null })
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.moreDetails }).click()
    await dialog.getByLabel(FIELD.typenschein).fill('TS-9')
    await dialog.getByRole('button', { name: DE_COMMON.actions.cancel }).click()
    await page.getByRole('button', { name: DE_COMMON.discardChanges.confirm, exact: true }).click()
    await expect(dialog).toBeHidden()

    let body: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/vehicles\/[^/?]+(\?.*)?$/), (route) => {
      if (route.request().method() === 'GET') return route.fallback()
      body = route.request().postDataJSON() as Record<string, unknown>
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    await page.getByRole('button', { name: DE_VEHICLES.detail.editVehicle }).click()
    const reopened = page.getByRole('dialog', { name: DE_VEHICLES.dialog.editTitle })
    await expect(reopened).toBeVisible()
    await expect(reopened.getByRole('button', { name: DE_VEHICLES.dialog.moreDetails })).toHaveAttribute('aria-expanded', 'false')
    await reopened.getByLabel(DE_VEHICLES.dialog.plate).fill('W-9')
    await testInfo.attach('aut1764-edit-cancelled-extras-dropped-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await reopened.getByRole('button', { name: DE_VEHICLES.dialog.saveChanges }).click()
    await expect.poll(() => body?.plate).toBe('W-9')
    expect(body?.typenschein_no ?? null).toBeNull()
  })

  test('WHEN no extra field is filled THEN the edit dialog keeps "Weitere Angaben" collapsed', async ({ page }, testInfo) => {
    const dialog = await openEdit(page, { engine_code: null, first_registration_date: null, co2_wltp_g_km: null, co2_nedc_g_km: null, typenschein_no: null, nova_class: null, emission_class: null })
    await expect(dialog.getByRole('button', { name: DE_VEHICLES.dialog.moreDetails })).toHaveAttribute('aria-expanded', 'false')
    await expect(dialog.getByLabel(FIELD.typenschein)).toBeHidden()
    await testInfo.attach('aut1764-edit-extra-empty-collapsed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Vehicle create dialog, registration upload (AUT-3644)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  const field = (normalized: unknown) => ({ raw: null, normalized, uncertainty: 0.05 })
  const intake = {
    id: 'int-1',
    state: 'AWAITING_REVIEW',
    evidence: {
      documentKind: 'AT_ZULASSUNGSSCHEIN',
      warnings: [],
      fields: {
        plate: field('W-1234'),
        vin: field('WVWZZZSYNTH000001'),
        make: field('Synthetic'),
        model: field('Demo'),
        firstRegistration: field('2019-03-12'),
        holder: field({ firstName: 'pilot', lastName: 'customer' }),
      },
    },
  }

  test('WHEN a certificate is picked on a phone THEN the fields are filled and listed without page scroll', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/registration-intakes/availability'), ok({ available: true }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/identity-lookup'), ok({ available: false, suggestion: null }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/registration-intakes'), ok(intake))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/registration-intakes/int-1'), (route) => route.fulfill({ status: 204 }))
    const dialog = await openCreateDialog(page)

    const chooser = page.waitForEvent('filechooser')
    const upload = dialog.getByRole('button', { name: DE_VEHICLES.scan.upload })
    await expect.poll(async () => Math.round((await upload.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await upload.click()
    await (await chooser).setFiles({ name: 'schein.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('synthetic') })

    await expect(dialog.getByTestId('vehicle-scan-result')).toBeVisible()
    await expect(dialog.getByLabel(DE_VEHICLES.dialog.plate, { exact: false }).first()).toHaveValue('W-1234')
    await dialog.getByTestId('vehicle-scan-result').scrollIntoViewIfNeeded()
    await expectNoPageScroll(page)
    await testInfo.attach('aut3644-vehicle-dialog-scan-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
