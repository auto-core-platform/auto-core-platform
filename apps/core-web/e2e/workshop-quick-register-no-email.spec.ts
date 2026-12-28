import { test, expect } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { openIntakeNewVehicleDialog, shopFormValues, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const oi = deWorkshop.orderIntake

test.describe('AUT-1941/AUT-1961: Annahme ohne E-Mail', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('registers the new vehicle without email and sends no empty string', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    let body: Record<string, unknown> | undefined
    const problems = watchForErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      body = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, json: { id: 'veh-1', customer: { id: 'cust-1' } } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ status: 201, json: { id: 'wo-1' } }),
    )
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, shopFormValues(oi, false))
    await testInfo.attach('intake-new-vehicle-no-email-form-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: oi.createOrder }).click()

    await expect.poll(() => body).toBeDefined()
    expect(body).not.toHaveProperty('email')
    expect(body).toMatchObject({ firstName: 'Susanne', lastName: 'Andere' })
    // AUT-1952: the intake page leads on into the vehicle check-in.
    await expect(page).toHaveURL(/\/workshop\/orders\/wo-1\/check-in$/)
    expect(problems.filter((problem) => !/wo-1/.test(problem)), 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-new-vehicle-no-email-created-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-3925: registers a new company with vehicle and order without leaving the intake page', async ({ page }, testInfo) => {
    let body: Record<string, unknown> | undefined
    let order: Record<string, unknown> | undefined
    const problems = watchForErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      body = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, json: { id: 'veh-1', customer: { id: 'cust-firm' } } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      order = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, json: { id: 'wo-1' } })
    })
    const personNames: string[] = [oi.firstName, oi.lastName]
    const values = Object.entries(shopFormValues(oi, false)).filter(([name]) => !personNames.includes(name))
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, {}, {})
    await dialog.getByRole('button', { name: oi.typeCompany }).click()
    for (const [name, value] of [...values, [oi.companyName, 'Muster Bau GmbH'], [oi.vatId, 'ATU12345678']]) {
      await dialog.getByPlaceholder(name, { exact: true }).or(dialog.getByLabel(name, { exact: true })).fill(value)
    }
    await dialog.getByLabel(oi.companyName).scrollIntoViewIfNeeded()
    await testInfo.attach('intake-new-company-form-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: oi.createOrder }).click()

    await expect(page).toHaveURL(/\/workshop\/orders\/wo-1\/check-in$/)
    expect(body).toMatchObject({ customerType: 'COMPANY', companyName: 'Muster Bau GmbH', vatId: 'ATU12345678' })
    expect(body).not.toHaveProperty('firstName')
    expect(order).toMatchObject({ customerId: 'cust-firm', vehicleId: 'veh-1' })
    expect(problems.filter((problem) => !/wo-1/.test(problem)), 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-new-company-created-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1946: required fields with only spaces keep the button disabled and send nothing', async ({ page }, testInfo) => {
    let posted = false
    const problems = watchForErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      posted = true
      await route.fulfill({ status: 201, json: { id: 'veh-1' } })
    })
    const blank = Object.fromEntries(Object.keys(shopFormValues(oi, false)).map((key) => [key, ' ']))
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, blank)

    await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeDisabled()
    expect(posted).toBe(false)
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-new-vehicle-blank-required-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
