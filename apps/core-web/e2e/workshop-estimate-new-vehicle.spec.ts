import { test, expect, type Page, type TestInfo } from '@playwright/test'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCustomerDetailResponse, createMockVehicle } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2475: "Neuer Kostenvoranschlag" for a customer without vehicle offers "Fahrzeug anlegen". */
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'
const NEW_VEHICLE_ID = 'veh-new-2475'
const LINK = `/workshop/estimates?action=estimate.create&quoteCustomerId=${CUSTOMER_ID}`
const VIEWPORTS = [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 812 },
]

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function mockApis(page: Page, existing: { id: string; plate: string }[]) {
  const vehicleBodies: Record<string, unknown>[] = []
  const estimateBodies: unknown[] = []
  let created = false
  await mockCursorList(page, { path: '/api/workshop/estimates', rows: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    estimateBodies.push(route.request().postDataJSON())
    return route.fulfill(json({ message: 'stop' }, 409))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates/quote-target'), (route) => route.fulfill(json({ target: 'NEW_ORDER' })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    vehicleBodies.push(route.request().postDataJSON())
    created = true
    return route.fulfill(json(createMockVehicle({ id: NEW_VEHICLE_ID, make: 'Skoda', model: 'Fabia', year: 2021, plate: 'W-2475X' }), 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) => {
    const vehicles = [
      ...existing.map((v) => ({ id: v.id, make: 'VW', model: 'Golf', year: 2019, plate: v.plate, vin: null })),
      ...(created ? [{ id: NEW_VEHICLE_ID, make: 'Skoda', model: 'Fabia', year: 2021, plate: 'W-2475X', vin: null }] : []),
    ]
    return route.fulfill(
      json(createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Mustermann', vehicles: vehicles as never })),
    )
  })
  return { vehicleBodies, estimateBodies }
}

async function fillVehicle(page: Page) {
  const dialog = page.getByRole('dialog', { name: deVehicles.dialog.addTitle })
  await expect(dialog.getByTestId('vehicle-dialog-customer')).toHaveText('Max Mustermann')
  await dialog.getByLabel(deVehicles.dialog.make).fill('Skoda')
  await dialog.getByLabel(deVehicles.dialog.model).fill('Fabia')
  await dialog.getByLabel(deVehicles.dialog.year).fill('2021')
  return dialog
}

test.describe('Neuer Kostenvoranschlag ohne Fahrzeug (AUT-2475)', () => {
  for (const viewport of VIEWPORTS) {
    test(`customer without vehicle: "Fahrzeug anlegen" creates it for this customer and preselects it (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const { vehicleBodies, estimateBodies } = await mockApis(page, [])
      await new AutoCorePage(page, '').navigate(LINK)

      const dialog = page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' })
      const submit = dialog.getByRole('button', { name: 'Auftrag mit KVA anlegen' })
      const add = dialog.getByRole('button', { name: 'Fahrzeug anlegen' })
      await expect(add).toBeVisible()
      await expect(submit).toBeDisabled()
      expect((await add.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 30)
      await attach(testInfo, `estimate-no-vehicle-add-action-de-${viewport.name}`, page)
      if (viewport.width === 375) await expectNoPageScroll(page)

      await add.click()
      const vehicleDialog = await fillVehicle(page)
      await vehicleDialog.getByRole('button', { name: deVehicles.dialog.create }).click()

      await expect(dialog.getByRole('combobox', { name: 'Fahrzeug' })).toContainText('W-2475X')
      await expect(submit).toBeEnabled()
      await expect(add).toHaveCount(0)
      expect(vehicleBodies).toEqual([expect.objectContaining({ make: 'Skoda', customer_id: CUSTOMER_ID })])
      await attach(testInfo, `estimate-no-vehicle-created-selected-de-${viewport.name}`, page)

      await submit.click()
      await expect.poll(() => estimateBodies.length).toBe(1)
      expect(estimateBodies[0]).toEqual({ customerId: CUSTOMER_ID, vehicleId: NEW_VEHICLE_ID, requested_by_customer: true })
    })
  }

  test('cancelling the vehicle dialog returns to the estimate dialog with entries kept', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const { vehicleBodies } = await mockApis(page, [])
    await new AutoCorePage(page, '').navigate(LINK)

    const dialog = page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' })
    await dialog.getByRole('button', { name: 'Fahrzeug anlegen' }).click()
    const vehicleDialog = page.getByRole('dialog', { name: deVehicles.dialog.addTitle })
    await expect(vehicleDialog).toBeVisible()
    await vehicleDialog.getByRole('button', { name: 'Abbrechen' }).click()

    await expect(vehicleDialog).toBeHidden()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Max Mustermann')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Fahrzeug anlegen' })).toBeVisible()
    expect(vehicleBodies).toEqual([])
    await attach(testInfo, 'estimate-no-vehicle-cancelled-de-1280', page)
  })

  test('customer with vehicles behaves as before and shows no "Fahrzeug anlegen"', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockApis(page, [
      { id: 'veh-a', plate: 'W-111A' },
      { id: 'veh-b', plate: 'W-222B' },
    ])
    await new AutoCorePage(page, '').navigate(LINK)

    const dialog = page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' })
    await expect(dialog.getByRole('combobox', { name: 'Fahrzeug' })).toBeEnabled()
    await expect(dialog.getByRole('button', { name: 'Fahrzeug anlegen' })).toHaveCount(0)
    await attach(testInfo, 'estimate-with-vehicles-no-add-action-de-1280', page)
  })
})
