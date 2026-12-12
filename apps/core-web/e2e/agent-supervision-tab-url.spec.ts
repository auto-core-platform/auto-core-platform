import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'

/** AUT-1244: the selected supervision tab and the status filter live in the URL. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function mockApis(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(json({ data: [], next_cursor: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-actions'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/decision-shadow-logs'), (route) =>
    route.fulfill(json({ data: [], nextCursor: null })),
  )
}

test('tab choice survives reload and Back returns to the previous tab (de, 1280)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const errors = watchErrors(page)
  await mockApis(page)
  await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
  await expect(page.getByTestId('tab-approvals')).toHaveAttribute('data-state', 'active')

  await page.getByTestId('tab-activity').click()
  await expect(page).toHaveURL(/tab=activity/)
  await page.reload()
  await expect(page.getByTestId('tab-activity')).toHaveAttribute('data-state', 'active')
  await expect(page.getByTestId('activity-tab')).toBeVisible()
  await testInfo.attach('supervision-tab-activity-after-reload-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await page.goBack()
  await expect(page).not.toHaveURL(/tab=activity/)
  await expect(page.getByTestId('tab-approvals')).toHaveAttribute('data-state', 'active')
  await expect(page.getByTestId('approvals-tab')).toBeVisible()
  await testInfo.attach('supervision-tab-approvals-after-back-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('invalid tab falls back to approvals and the all-status filter survives reload (de, 375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await mockApis(page)
  await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision?tab=bogus')
  await expect(page.getByTestId('tab-approvals')).toHaveAttribute('data-state', 'active')

  await page.getByTestId('filter-all-btn').click()
  await expect(page).toHaveURL(/view=all/)
  await page.reload()
  await expect(page.getByTestId('filter-all-btn')).toBeVisible()
  await expect(page).toHaveURL(/view=all/)
  await expect(page.getByTestId('filter-pending-btn')).toBeVisible()
  await testInfo.attach('supervision-filter-all-after-reload-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
