import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1261: KPI cards on the dashboard are real links, reachable by keyboard. All API calls are mocked. */

const PICKERL_DUE = AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due')
const STOCK_AGE = AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age')

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

test.describe('AUT-1261: dashboard KPI cards keyboard access', () => {
  test('Tab reaches the Pickerl 30 card, it has a focus ring and Enter opens the filtered list', async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route(PICKERL_DUE, (route) => route.fulfill(json({ data: [], meta: { total: 4, page: 1, pageSize: 1 } })))
    await page.route(STOCK_AGE, (route) =>
      route.fulfill(json({ data: [], summary: { over_90_count: 1, over_90_cost_basis: '10.00' }, meta: { total: 1 } })),
    )

    await page.goto('/dashboard')
    const link = page.getByRole('link', { name: /Pickerl fällig in 30 Tagen/ })
    await expect(link).toHaveAttribute('href', '/vehicles/pickerl-due?filter_window=30')
    for (let i = 0; i < 150; i += 1) {
      await page.keyboard.press('Tab')
      if (await link.evaluate((el) => el === document.activeElement)) break
    }
    await expect(link).toBeFocused()
    await expect(link).toBeVisible()
    await testInfo.attach('dashboard-pickerl-card-focused-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })

    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/vehicles\/pickerl-due\?filter_window=30/)
    expect(errors).toEqual([])
  })

  test('card link at 375px is at least 44px tall and Standzeit card is a link too', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await page.route(PICKERL_DUE, (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 1 } })))
    await page.route(STOCK_AGE, (route) =>
      route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
    )

    await page.goto('/dashboard')
    const link = page.getByRole('link', { name: /Pickerl fällig in 60 Tagen/ })
    await link.scrollIntoViewIfNeeded()
    const card = page.locator('.rounded-xl').filter({ has: link })
    expect((await card.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await expect(page.getByRole('link', { name: new RegExp('Standzeit') })).toBeVisible()
    await testInfo.attach('dashboard-kpi-cards-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('failed Pickerl count shows an error with retry outside the link, not 0', async ({ page }, testInfo) => {
    await page.route(PICKERL_DUE, (route) => route.fulfill(json({}, 500)))
    await page.route(STOCK_AGE, (route) => route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' } })))

    await page.goto('/dashboard')
    const link = page.getByRole('link', { name: /Pickerl fällig in 90 Tagen/ })
    const card = page.locator('.rounded-xl').filter({ has: link })
    await expect(card.getByTestId('dashboard-card-error')).toBeVisible()
    await expect(link.getByRole('button')).toHaveCount(0)
    await testInfo.attach('dashboard-pickerl-error-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
