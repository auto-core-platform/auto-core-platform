import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockGewaehrleistungDueRow } from './utils/gewaehrleistung-due-rows'

/** AUT-1782: Gewährleistung due cards on the dashboard open the list with the matching window. API calls are mocked. */

const GW_DUE = AutoCorePage.apiRouteMatcher('/api/vehicle-stock/gewaehrleistung-due')
const WORKSHOP_KPIS = AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis')

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const ROWS = [0, 1, 2].map(mockGewaehrleistungDueRow)

test.describe('AUT-1782: Gewährleistung cards on the dashboard', () => {
  for (const width of [1280, 375]) {
    test(`card shows the count and opens the list with ?days=30 (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.route(WORKSHOP_KPIS, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }))
      await mockCursorList(page, { path: '/api/vehicle-stock/gewaehrleistung-due', rows: ROWS })
      const problems: string[] = []
      page.on('pageerror', (error) => problems.push(error.message))
      page.on('response', (response) => {
        if (response.status() >= 400 && response.url().includes('gewaehrleistung-due')) problems.push(`${response.status()} ${response.url()}`)
      })

      await page.goto('/dashboard')
      const link = page.getByRole('link', { name: /Gewährleistung endet in 30 Tagen/ })
      await expect(link).toHaveAttribute('href', '/vehicles/gewaehrleistung-due?days=30')
      await expect(link.locator('xpath=ancestor::div[contains(@class,"rounded")][1]')).toContainText(String(ROWS.length))
      await link.scrollIntoViewIfNeeded()
      await testInfo.attach(`dashboard-gewaehrleistung-card-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await link.click()
      await expect(page).toHaveURL(/\/vehicles\/gewaehrleistung-due\?days=30/)
      await expect(page.getByLabel('Zeitraum')).toHaveValue('30')
      await expect(page.getByRole('heading', { name: 'Gewährleistung fällig' })).toBeVisible()
      await expect(page.getByText('GW-100')).toBeVisible()
      await expect(page.getByText('GW-102')).toBeVisible()
      await expect(page.getByText('Anzahl nicht verfügbar')).toHaveCount(0)
      await expect(page.getByText(String(ROWS.length), { exact: true }).first()).toBeVisible()
      await testInfo.attach(`dashboard-gewaehrleistung-card-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }

  test('a load error shows an error with retry instead of 0', async ({ page }, testInfo) => {
    await page.route(WORKSHOP_KPIS, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }))
    await page.route(GW_DUE, (route) => route.fulfill(json({ message: 'boom' }, 500)))

    await page.goto('/dashboard')
    const card = page.getByRole('link', { name: /Gewährleistung endet in 60 Tagen/ }).locator('xpath=ancestor::div[contains(@class,"rounded")][1]')
    await expect(card.getByTestId('dashboard-card-error')).toBeVisible()
    await expect(card.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('dashboard-gewaehrleistung-card-error-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
