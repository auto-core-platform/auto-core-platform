import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { mockPlannerApi } from './utils/planner-mocks'

/** AUT-2519: the planner sheets focus their first field on open, never "Schließen", and Esc returns focus to the opener. */
const BAY = createMockBay({ id: 'bay-focus-1', name: 'Bay 01', isActive: true, sortOrder: 1 })
const ORDER_ID = 'order-focus-1'
const DATE = '2026-12-07'

async function setup(page: Page) {
  const planner = {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-13T23:00:00.000Z' },
    openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '16:00' })),
    holidays: [],
    bays: [BAY],
    employeesAway: [],
    bookings: [],
  }
  await mockPlannerApi(page, { planner, bays: [BAY], mechanics: [], viewMode: 'week' })
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0900', status: 'INTAKE' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-focus-1'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockVehicle({ id: 'veh-focus-1' })) }),
  )
}

for (const width of [375, 1280]) {
  test.describe(`Planner sheet focus at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await setup(page)
    })

    test(`WHEN "Werkstattauftrag planen" opens THEN the search field has the focus, typing lands in it, Esc asks before dropping it and discarding returns to the opener`, async ({ page }, testInfo) => {
      await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}`)
      const opener = page.getByRole('button', { name: '+ Werkstattauftrag' })
      await opener.click()
      const sheet = page.getByRole('dialog', { name: 'Werkstattauftrag planen' })
      const search = sheet.getByLabel('Fahrzeug oder Kunde suchen')

      await expect(search).toBeFocused()
      await expect(sheet.getByRole('button', { name: 'Schließen' })).not.toBeFocused()
      await page.keyboard.type('W-QA24')
      await expect(search).toHaveValue('W-QA24')
      await testInfo.attach(`planner-create-sheet-focus-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // AUT-4127: with input, Escape and a click outside ask first.
      const question = page.getByRole('alertdialog', { name: 'Eingaben verwerfen?' })
      await page.keyboard.press('Escape')
      await expect(question.getByRole('button', { name: 'Weiter bearbeiten' })).toBeFocused()
      await testInfo.attach(`planner-create-sheet-discard-question-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.keyboard.press('Enter')
      await expect(question).toBeHidden()
      await expect(search).toBeFocused()
      await expect(search).toHaveValue('W-QA24')

      // The sheet leaves no free overlay at 375px, so there is nothing to click beside it there.
      if (width > 375) {
        await page.mouse.click(10, 400)
        await expect(question).toBeVisible()
      } else {
        await page.keyboard.press('Escape')
      }
      await question.getByRole('button', { name: 'Verwerfen' }).click()
      await expect(sheet).toBeHidden()
      await expect(opener).toBeFocused()
      await testInfo.attach(`planner-create-sheet-esc-focus-return-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN "Termin planen" opens for an existing order THEN a field has the focus, not Schließen`, async ({ page }, testInfo) => {
      await new AutoCorePage(page, 'Werkstattplaner').navigate(`/workshop/planner?date=${DATE}&action=create&vehicleId=veh-focus-1&orderId=${ORDER_ID}`)
      const sheet = page.getByRole('dialog', { name: 'Termin planen' })
      await expect(sheet).toBeVisible()

      await expect(sheet.getByRole('combobox').first()).toBeFocused()
      await expect(sheet.getByRole('button', { name: 'Schließen' })).not.toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('listbox')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('listbox')).toBeHidden()
      await expect(sheet.getByRole('combobox').first()).toBeFocused()
      await testInfo.attach(`planner-schedule-sheet-focus-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
