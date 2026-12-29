import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'

/** AUT-3660: the phone card of "Pickerl fällig" names customer and vehicle and lets the advisor call. */
const PHONE = { width: 390, height: 844 }

const BASE_ROW = {
  pickerl_due: { status: 'DUE_SOON', due_month: '2026-12', warnings: [] },
}
const ROWS = [
  {
    ...BASE_ROW,
    id: 'v-call',
    make: 'Audi',
    model: 'A4',
    plate: 'W-CALL-1',
    customer: { first_name: 'Anna', last_name: 'Telefon', phone: '+43660111222', type: 'PRIVATE' },
    phone_consent_allowed: true,
  },
  {
    ...BASE_ROW,
    id: 'v-nocall',
    make: 'VW',
    model: 'Golf',
    plate: 'W-OHNE-1',
    customer: { first_name: 'Bernd', last_name: 'Ohne', phone: '+43660333444', type: 'PRIVATE' },
    phone_consent_allowed: false,
  },
]

function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/vehicles/pickerl-due')) errors.push(response.url())
  })
  return errors
}

async function openList(page: Page, rows: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
    if (route.request().url().includes('/export')) return route.continue()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse(rows, rows.length)),
    })
  })
  await page.setViewportSize(PHONE)
  await page.goto('/vehicles/pickerl-due')
  await page.waitForLoadState('networkidle')
}

async function attach(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function height(locator: import('@playwright/test').Locator) {
  return (await locator.boundingBox())?.height ?? 0
}

async function expectNoPageScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

test('WHEN the list is opened at 390 px THEN each card names customer, vehicle and a callable number with at most two buttons', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  await openList(page, ROWS)

  const card = page.getByRole('listitem').filter({ hasText: 'W-CALL-1' })
  await expect(card).toContainText('Anna Telefon')
  await expect(card).toContainText('Audi A4')
  const call = card.getByRole('link', { name: '+43660111222' })
  await expect(call).toHaveAttribute('href', 'tel:+43660111222')
  expect(await height(call)).toBeGreaterThanOrEqual(44)

  // The two buttons: "Kontakt erfassen" and the "..." menu (the row itself is a tap target, not a button).
  const buttons = card.locator('button')
  await expect(buttons).toHaveCount(2)
  for (const button of await buttons.all()) expect(await height(button)).toBeGreaterThanOrEqual(44)
  await expectNoPageScroll(page)
  await card.scrollIntoViewIfNeeded()
  await attach(page, testInfo, 'pickerl-due-phone-card-consent-de-390')

  // The tap starts the call and does not open the vehicle.
  await call.evaluate((link) => link.addEventListener('click', (event) => {
    event.preventDefault()
    link.setAttribute('data-tapped', 'true')
  }))
  await call.click()
  await expect(call).toHaveAttribute('data-tapped', 'true')
  await expect(page).toHaveURL(/\/vehicles\/pickerl-due/)
  expect(errors).toEqual([])
})

test('WHEN there is no phone consent THEN the card shows the hint in place of the number', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  await openList(page, ROWS)

  const card = page.getByRole('listitem').filter({ hasText: 'W-OHNE-1' })
  await expect(card.getByTestId('pickerl-no-consent-badge')).toHaveText('Keine Einwilligung')
  await expect(card.getByText('Einwilligung beim nächsten Besuch oder schriftlich einholen')).toBeVisible()
  await expect(card.locator('a[href^="tel:"]')).toHaveCount(0)
  await expect(card).not.toContainText('+43660333444')
  await expect(card.locator('button')).toHaveCount(2)
  await card.scrollIntoViewIfNeeded()
  await expectNoPageScroll(page)
  await attach(page, testInfo, 'pickerl-due-phone-card-no-consent-de-390')
  expect(errors).toEqual([])
})

test('WHEN the card menu is opened THEN sticker, order and hide are there with 44 px targets', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  await openList(page, ROWS)

  const card = page.getByRole('listitem').filter({ hasText: 'W-CALL-1' })
  await card.getByRole('button', { name: /Aktionen für/ }).click()
  for (const name of ['Kontakt erfassen', 'Neue Plakette eintragen', '§57a-Auftrag anlegen', 'Nicht mehr erinnern']) {
    const item = page.getByRole('menuitem', { name })
    await expect(item).toBeVisible()
    expect(await height(item)).toBeGreaterThanOrEqual(44)
  }
  await attach(page, testInfo, 'pickerl-due-phone-card-menu-de-390')
  await page.getByRole('menuitem', { name: 'Neue Plakette eintragen' }).click()
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Neue Plakette eintragen · W-CALL-1' })).toBeVisible()
  expect(errors.filter((error) => !error.includes('/api/vehicles/v-call'))).toEqual([])
})

test('WHEN no vehicle is due THEN the phone list shows the empty state without cards', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  await openList(page, [])

  await expect(page.getByTestId('pickerl-phone-card')).toHaveCount(0)
  await expectNoPageScroll(page)
  await attach(page, testInfo, 'pickerl-due-phone-card-empty-de-390')
  expect(errors).toEqual([])
})
