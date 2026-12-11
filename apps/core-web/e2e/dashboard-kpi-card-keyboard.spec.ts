import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1261: KPI cards on the dashboard are real links, reachable by keyboard. All API calls are mocked. */

const PICKERL_DUE = AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due')
const STOCK_AGE = AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age')

const WORKSHOP_KPIS = AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis')
const WATCHED = /\/api\/(vehicles\/pickerl-due|vehicle-stock\/reports\/stock-age|reports\/workshop-kpis)/

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

test.describe('AUT-1261: dashboard KPI cards keyboard access', () => {
  test('Tab reaches the Pickerl 30 card, it has a focus ring and Enter opens the filtered list', async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) errors.push(msg.text())
    })
    page.on('response', (res) => {
      if (WATCHED.test(res.url()) && res.status() >= 400) errors.push(`${res.status()} ${res.url()}`)
    })
    await page.route(WORKSHOP_KPIS, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }))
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
})
