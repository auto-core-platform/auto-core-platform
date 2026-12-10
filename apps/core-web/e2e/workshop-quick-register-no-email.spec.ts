import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { openQuickRegisterDialog, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const qr = deWorkshop.quickRegister

async function openDialog(page: Page) {
  return openQuickRegisterDialog(page, deWorkshop.intakeDashboard.quickRegister, {
    [qr.vin]: 'W0L0AHL4877000778',
    [qr.plate]: 'W-778NEU',
    [qr.make]: 'Opel',
    [qr.model]: 'Astra',
    [qr.year]: '2015',
    [qr.firstName]: 'Erika',
    [qr.lastName]: 'Neukundin',
    [qr.phone]: '0676 5550001',
  })
}

test.describe('AUT-1941: Schnellanlage ohne E-Mail', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('registers without email and sends no empty string', async ({ page }, testInfo) => {
    let body: Record<string, unknown> | undefined
    const problems = watchForErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      body = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, json: { id: 'veh-1' } })
    })
    const dialog = await openDialog(page)
    await dialog.getByRole('button', { name: qr.register }).click()

    const toast = page.getByText(qr.success)
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    expect(body).toBeDefined()
    expect(body).not.toHaveProperty('email')
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('quick-register-no-email-success-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('invalid email shows the field error and keeps input', async ({ page }, testInfo) => {
    const dialog = await openDialog(page)
    await dialog.getByLabel(qr.email, { exact: true }).fill('max@')
    await dialog.getByRole('button', { name: qr.register }).click()

    await expect(dialog.getByText(qr.emailInvalid)).toBeVisible()
    await expect(dialog.getByLabel(qr.vin, { exact: true })).toHaveValue('W0L0AHL4877000778')
    await testInfo.attach('quick-register-invalid-email-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1946: required fields with only spaces show Pflichtfeld and send nothing', async ({ page }, testInfo) => {
    let posted = false
    const problems = watchForErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      posted = true
      await route.fulfill({ status: 201, json: { id: 'veh-1' } })
    })
    const dialog = await openQuickRegisterDialog(page, deWorkshop.intakeDashboard.quickRegister, {
      [qr.vin]: ' ',
      [qr.plate]: ' ',
      [qr.make]: ' ',
      [qr.model]: ' ',
      [qr.firstName]: ' ',
      [qr.lastName]: ' ',
    })
    await dialog.getByRole('button', { name: qr.register }).click()

    // AUT-1948: plate and VIN share one message, the four remaining text fields show "Pflichtfeld".
    await expect(dialog.getByText(qr.required)).toHaveCount(4)
    await expect(dialog.getByText(qr.plateOrVinRequired)).toBeVisible()
    expect(posted).toBe(false)
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('quick-register-blank-required-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
