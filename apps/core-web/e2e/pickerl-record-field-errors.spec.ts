import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'
import { clickPickerlRowAction } from './helpers/pickerl-card-action'

/** AUT-1817: "Neue Plakette eintragen" checks month/year before sending and shows backend rule codes at the field. */
const PICKERL_API = /\/api\/vehicles\/(vehicle-pk05\/(inspection-records|pickerl-open-order)|pickerl-due)/

function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && PICKERL_API.test(response.url()) && !response.url().includes('inspection-records')) {
      errors.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  return errors
}

async function mockPickerl(page: Page, postResponse?: { status: number; body: unknown }) {
  const posts: Array<Record<string, unknown>> = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
    if (route.request().url().includes('/export')) return route.continue()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([
        {
          id: 'vehicle-pk05',
          make: 'VW',
          model: 'Golf',
          plate: 'W-PK05',
          customer: { id: 'c1', first_name: 'Alex', last_name: 'Test', type: 'PRIVATE' },
          open_pickerl_order: null,
          pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
        },
      ], 1)),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-pk05/pickerl-open-order'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-pk05/inspection-records'), async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON() as Record<string, unknown>)
      const response = postResponse ?? { status: 201, body: { id: 'rec-1' } }
      return route.fulfill({ status: response.status, contentType: 'application/json', body: JSON.stringify(response.body) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  })
  return posts
}

async function openDialog(page: Page) {
  await page.goto('/vehicles/pickerl-due')
  await clickPickerlRowAction(page, 'Neue Plakette eintragen')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Begutachtet am')).toBeVisible()
  await expect(dialog.getByRole('heading', { name: /^Neue Plakette eintragen · W-PK05$/ })).toBeVisible()
  return dialog
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: '375', width: 375, height: 800 },
]) {
  test(`WHEN the month is picked THEN only the twelve month names are offered, no free number (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    const browserErrors = collectBrowserErrors(page)
    await mockPickerl(page)
    const dialog = await openDialog(page)

    await dialog.getByLabel('Monat').click()
    await expect(page.getByRole('option')).toHaveCount(12)
    await expect(page.getByRole('option', { name: 'Dezember' })).toBeVisible()
    await testInfo.attach(`pickerl-month-select-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(browserErrors).toEqual([])
  })

  test(`WHEN the sticker month lies before the inspection month THEN the month field shows the text and nothing is sent (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    const browserErrors = collectBrowserErrors(page)
    const posts = await mockPickerl(page)
    const dialog = await openDialog(page)

    await dialog.getByLabel('Begutachtet am').fill('15.06.2026')
    await dialog.getByLabel('Plakette Fälligkeit Jahr').click()
    await page.getByRole('option', { name: '2026' }).click()
    await dialog.getByLabel('Monat').click()
    await page.getByRole('option', { name: 'Mai' }).click()
    await dialog.getByRole('button', { name: 'Speichern' }).click()

    await expect(dialog.getByText('Die Plakette darf nicht vor dem Begutachtungsmonat ablaufen.')).toBeVisible()
    await expect(dialog.getByLabel('Monat')).toHaveAttribute('aria-invalid', 'true')
    expect(posts).toEqual([])
    await testInfo.attach(`pickerl-plakette-before-inspection-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(browserErrors).toEqual([])
  })
}

test('WHEN the server rejects a future inspection date THEN the date field shows the coded text instead of a generic toast', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page)
  const posts = await mockPickerl(page, {
    status: 400,
    body: { statusCode: 400, code: 'INSPECTION_RECORD_INSPECTED_ON_IN_FUTURE', message: 'inspected_on cannot be in the future' },
  })
  const dialog = await openDialog(page)

  await dialog.getByRole('button', { name: 'Speichern' }).click()

  await expect(dialog.getByText('Das Begutachtungsdatum darf nicht in der Zukunft liegen.')).toBeVisible()
  await expect(dialog.getByLabel('Begutachtet am')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText('Die Anfrage konnte nicht verarbeitet werden.')).toHaveCount(0)
  expect(posts).toHaveLength(1)
  await testInfo.attach('pickerl-inspected-on-future-server-code-de', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  expect(browserErrors).toEqual([])
})
