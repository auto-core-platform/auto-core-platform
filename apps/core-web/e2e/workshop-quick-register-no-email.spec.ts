import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const qr = deWorkshop.quickRegister

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

async function openDialog(page: Page) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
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
})
