import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

type OrderIntakeCopy = {
  vinPlaceholder: string
  platePlaceholder: string
  makePlaceholder: string
  modelPlaceholder: string
  yearPlaceholder: string
  firstName: string
  lastName: string
  email: string
  phone: string
  street: string
  zip: string
  city: string
  odometerPlaceholder: string
  fuelPlaceholder: string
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

/** Opens the shared intake dialog on the new-vehicle tab (page button) and fills the given fields by placeholder. */
export async function openIntakeNewVehicleDialog(
  page: Page,
  openButtonName: string,
  values: Record<string, string>,
  options: { path?: string; afterOpen?: (page: Page) => Promise<void> } = {},
) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  // The intake page lists today's appointments (AUT-1956).
  await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
  await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', bookings: [] })
  await new AutoCorePage(page, '').navigate(options.path ?? '/workshop/intake')
  await page.getByRole('button', { name: openButtonName }).click()
  await options.afterOpen?.(page)
  const dialog = page.getByRole('dialog')
  for (const [name, value] of Object.entries(values)) {
    // Required customer fields (AUT-2479) carry a visible label; the other fields a placeholder.
    const byPlaceholder = dialog.getByPlaceholder(name, { exact: true })
    const field = (await byPlaceholder.count()) > 0 ? byPlaceholder : dialog.getByLabel(name, { exact: true })
    await field.fill(value)
  }
  return dialog
}

export function shopFormValues(copy: OrderIntakeCopy, withEmail: boolean) {
  return {
    [copy.vinPlaceholder]: 'ZFA31200000999001',
    [copy.platePlaceholder]: 'W-NEU2',
    [copy.makePlaceholder]: 'Fiat',
    [copy.modelPlaceholder]: 'Punto',
    [copy.yearPlaceholder]: '2012',
    [copy.firstName]: 'Susanne',
    [copy.lastName]: 'Andere',
    [copy.street]: 'Hauptstraße 1',
    [copy.zip]: '1010',
    [copy.city]: 'Wien',
    ...(withEmail ? { [copy.email]: 'max@example.at' } : {}),
    [copy.phone]: '0699 1111111',
    [copy.odometerPlaceholder]: '12000',
    [copy.fuelPlaceholder]: '50',
  }
}
