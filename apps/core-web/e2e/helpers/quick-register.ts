import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import deWorkshop from '../../../../locales/de/workshop.json' with { type: 'json' }

const qr = deWorkshop.quickRegister

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
export function watchForErrors(page: Page) {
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

export async function openQuickRegisterDialog(page: Page) {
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

