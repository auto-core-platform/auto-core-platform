import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { openIntakeNewVehicleDialog, shopFormValues, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const oi = deWorkshop.orderIntake

test.describe('AUT-1948/AUT-1961: Annahme ohne FIN', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('registers with the plate only and sends no VIN', async ({ page }, testInfo) => {
    let body: Record<string, unknown> | undefined
    const problems = watchForErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      body = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, json: { id: 'veh-1', customer: { id: 'cust-1' } } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ status: 201, json: { id: 'wo-1' } }),
    )
    const values = { ...shopFormValues(oi, false), [oi.vinPlaceholder]: '', [oi.platePlaceholder]: 'W-778NEU' }
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, values)
    await testInfo.attach('intake-plate-only-form-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: oi.createOrder }).click()

    await expect.poll(() => body).toBeDefined()
    expect(body).toMatchObject({ plate: 'W-778NEU' })
    expect(body).not.toHaveProperty('vin')
    expect(problems.filter((problem) => !/wo-1/.test(problem)), 'console, page and network errors').toEqual([])
  })

  test('without plate and VIN the button stays disabled', async ({ page }) => {
    const values = { ...shopFormValues(oi, false), [oi.vinPlaceholder]: '', [oi.platePlaceholder]: '' }
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, values)
    await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeDisabled()
  })
})
