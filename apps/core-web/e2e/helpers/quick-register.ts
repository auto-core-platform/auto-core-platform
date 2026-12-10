import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

type QuickRegisterLabels = {
  vin: string
  plate: string
  make: string
  model: string
  year: string
  firstName: string
  lastName: string
  email: string
  phone: string
}

/** Collects console errors, page errors and failed or 4xx/5xx responses; `allowed` patterns are expected noise. */
export function watchForErrors(page: Page, allowed: RegExp[] = []) {
  const problems: string[] = []
  const add = (text: string) => {
    if (!allowed.some((pattern) => pattern.test(text))) problems.push(text)
  }
  page.on('console', (message) => {
    if (message.type() === 'error') add(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => add(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => add(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) add(`${response.status()}: ${response.url()}`)
  })
  return problems
}

export async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/** Opens the Schnellanlage dialog and fills the given fields by their (localized) labels. */
export async function openQuickRegisterDialog(
  page: Page,
  openButtonName: string,
  values: Record<string, string>,
) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  // The intake page lists today's appointments (AUT-1956).
  await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
  await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', bookings: [] })
  await new AutoCorePage(page, '').navigate('/workshop/intake')
  await page.getByRole('button', { name: openButtonName }).click()
  const dialog = page.getByRole('dialog')
  for (const [label, value] of Object.entries(values)) {
    await dialog.getByLabel(label, { exact: true }).fill(value)
  }
  return dialog
}

export function shopFormValues(labels: QuickRegisterLabels, withEmail: boolean) {
  return {
    [labels.vin]: 'ZFA31200000999001',
    [labels.plate]: 'W-NEU2',
    [labels.make]: 'Fiat',
    [labels.model]: 'Punto',
    [labels.year]: '2012',
    [labels.firstName]: 'Susanne',
    [labels.lastName]: 'Andere',
    ...(withEmail ? { [labels.email]: 'max@example.at' } : {}),
    [labels.phone]: '0699 1111111',
  }
}
