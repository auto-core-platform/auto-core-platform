import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout'

/** AUT-2492: vehicle cards show year and VIN end, the list toolbar is labelled, the detail header has one primary action. */
const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-2492', make: 'VW', model: 'QA24-Golf', year: 2019, plate: 'W-QA24A', vin: 'WVWZZZ1KZAW000002' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openList(page: Page, width: number) {
  await mockJson(page, '/api/vehicles', { data: [vehicle], meta: { total: 1, page: 1, limit: 10, pageCount: 1 } })
  await page.setViewportSize({ width, height: 844 })
  await new AutoCorePage(page, '').navigate('/vehicles')
  await expect(page.locator('[data-table-row="true"]').first()).toBeVisible()
}

async function openDetail(page: Page, width: number) {
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await page.setViewportSize({ width, height: 844 })
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

test.describe('Vehicles on a phone (AUT-2492)', () => {
  for (const width of PHONE_WIDTHS) {
    test(`WHEN /vehicles opens at ${width}px THEN each card shows year and the VIN end`, async ({ page }, testInfo) => {
      await openList(page, width)
      const card = page.locator('[data-table-row="true"]').first()
      await expect(card).toContainText(deVehicles.list.columns.year)
      await expect(card).toContainText('2019')
      await expect(card.getByTestId('vehicle-card-vin-tail')).toHaveText('…000002')
      expect(await card.innerText(), 'full VIN is not rendered on the card').not.toContain('WVWZZZ1KZAW000002')
      await expectNoPageScroll(page)
      await testInfo.attach(`vehicle-cards-year-vin-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN the toolbar renders at ${width}px THEN every action has a visible label and an accessible name`, async ({ page }, testInfo) => {
      await openList(page, width)
      const actions = page.getByTestId('data-table-toolbar-actions')
      await expect(actions.getByRole('button', { name: deCommon.dataTable.columns })).toBeVisible()
      for (const button of await actions.getByRole('button').all()) {
        if (!(await button.isVisible())) continue
        const visibleText = (await button.innerText()).trim()
        expect(visibleText.length, 'visible label').toBeGreaterThan(0)
        const name = (await button.getAttribute('aria-label')) ?? visibleText
        expect(name.length, 'accessible name').toBeGreaterThan(0)
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
      await expectNoPageScroll(page)
      await testInfo.attach(`vehicle-toolbar-labels-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN /vehicles/<id> opens at ${width}px THEN one primary button, the rest in the menu, back arrow flush left`, async ({ page }, testInfo) => {
      await openDetail(page, width)
      const title = page.getByRole('heading', { level: 1 })
      const back = page.getByRole('button', { name: deVehicles.detail.aria.goBack })
      const titleBox = (await title.boundingBox())!
      const backBox = (await back.boundingBox())!
      // Arrow above the title, title not indented next to it.
      expect(backBox.y + backBox.height).toBeLessThanOrEqual(titleBox.y + 1)
      expect(titleBox.x).toBeLessThanOrEqual(16)
      expect(backBox.x).toBeLessThanOrEqual(8)

      // Anti-criterion: no second full button row; only Bearbeiten is a text button.
      await expect(page.getByRole('button', { name: deVehicles.detail.editVehicle })).toBeVisible()
      await expect(page.getByRole('button', { name: deVehicles.detail.serviceOrder })).toBeHidden()
      await expect(page.getByRole('button', { name: deVehicles.detail.newEstimate })).toBeHidden()
      const more = page.getByRole('button', { name: deVehicles.detail.moreActions })
      await expect(more).toBeVisible()
      expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      const editBox = (await page.getByRole('button', { name: deVehicles.detail.editVehicle }).boundingBox())!
      expect(Math.abs(editBox.y - (await more.boundingBox())!.y)).toBeLessThan(4)

      await more.click()
      await expect(page.getByRole('menuitem', { name: deVehicles.detail.serviceOrder })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: deVehicles.detail.newEstimate })).toBeVisible()
      await expectNoPageScroll(page)
      await testInfo.attach(`vehicle-detail-menu-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN /vehicles/<id> opens at 1280px THEN all actions stay visible as buttons and the menu is hidden', async ({ page }, testInfo) => {
    await openDetail(page, 1280)
    await expect(page.getByRole('button', { name: deVehicles.detail.editVehicle })).toBeVisible()
    await expect(page.getByRole('button', { name: deVehicles.detail.newEstimate })).toBeVisible()
    await expect(page.getByRole('button', { name: deVehicles.detail.serviceOrder })).toBeVisible()
    await expect(page.getByRole('button', { name: deVehicles.lifecycle.decommission.action, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: deVehicles.lifecycle.delete.action, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: deVehicles.detail.moreActions })).toBeHidden()
    await testInfo.attach('vehicle-detail-actions-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
