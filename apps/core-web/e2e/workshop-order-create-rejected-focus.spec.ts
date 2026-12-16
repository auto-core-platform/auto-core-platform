import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson, shopFormValues } from './helpers/quick-register'
import { createMockListResponse } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2614 (R26): a rejected "+ Auftrag" must not leave focus on <body>, whether the dialog stays or closes. */
const oi = deWorkshop.orderIntake

for (const width of [375, 1280]) {
  test(`rejected create from "+ Auftrag" keeps focus off body (de, ${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', [])
    await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) =>
      route.fulfill({ status: 201, json: { id: 'veh-1', customer: { id: 'cust-1' } } }),
    )
    let posts = 0
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ status: 200, json: createMockListResponse([]) })
      posts += 1
      return route.fulfill({ status: 422, json: { statusCode: 422, message: 'Rejected' } })
    })
    await new AutoCorePage(page, '').navigate('/workshop/orders')
    const opener = page.getByRole('button', { name: deWorkshop.orders.list.newOrder, exact: true })
    await opener.focus()
    await opener.click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('tab', { name: oi.tabNewVehicle }).click()
    await dialog.getByRole('button', { name: oi.createNew, exact: true }).click()
    for (const [name, value] of Object.entries(shopFormValues(oi, false))) {
      const byPlaceholder = dialog.getByPlaceholder(name, { exact: true })
      const field = (await byPlaceholder.count()) > 0 ? byPlaceholder : dialog.getByLabel(name, { exact: true })
      await field.fill(value)
    }
    await dialog.getByLabel(oi.odometerPlaceholder).fill('12000')
    await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
    await dialog.getByRole('button', { name: oi.createOrder }).click()

    await expect.poll(() => posts).toBe(1)
    await expect(dialog.getByTestId('intake-create-error')).toBeVisible()
    // The dialog stays open with the error (AUT-2700 owns the wording); if it closes, the opener takes focus back.
    await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(false)
    await testInfo.attach(`aut-2614-order-create-rejected-focus-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })
}
