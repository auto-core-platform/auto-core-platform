import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const qr = deWorkshop.quickRegister

async function openDialog(page: import('@playwright/test').Page) {
  await new AutoCorePage(page, '').navigate('/workshop/intake')
  await page.getByRole('button', { name: deWorkshop.intakeDashboard.quickRegister }).click()
  const dialog = page.getByRole('dialog')
  const values: Record<string, string> = {
    [qr.vin]: 'W0L0AHL4877000778',
    [qr.plate]: 'W-778NEU',
    [qr.make]: 'Opel',
    [qr.model]: 'Astra',
    [qr.firstName]: 'Erika',
    [qr.lastName]: 'Neukundin',
    [qr.phone]: '0676 5550001',
  }
  for (const [label, value] of Object.entries(values)) {
    await dialog.getByLabel(label, { exact: true }).fill(value)
  }
  return dialog
}

test.describe('AUT-1941: Schnellanlage ohne E-Mail', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('registers without email and sends no empty string', async ({ page }, testInfo) => {
    let body: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
      body = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, json: { id: 'veh-1' } })
    })
    const dialog = await openDialog(page)
    await dialog.getByRole('button', { name: qr.register }).click()

    await expect(page.getByText(qr.success)).toBeVisible()
    expect(body).toBeDefined()
    expect(body).not.toHaveProperty('email')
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
})
