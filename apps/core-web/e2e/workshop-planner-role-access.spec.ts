import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { DE_WORKSHOP } from './helpers/de-workshop'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const PLANNER_URL = AutoCorePage.apiRouteMatcher('/api/workshop/planner')

async function openPlannerAs(page: Page, role: 'ACCOUNTING' | 'ADMIN', plannerStatus: number | null) {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  }
  const plannerRequests: string[] = []
  await page.route(PLANNER_URL, (route) => {
    plannerRequests.push(route.request().url())
    if (plannerStatus === null) return route.continue()
    return route.fulfill({ status: plannerStatus, contentType: 'application/json', body: '{}' })
  })
  await ensureDefaultScopeContextHandshake(page)
  await page.goto('/workshop/planner')
  return plannerRequests
}

test.describe('Workshop planner role access (AUT-2412)', () => {
  test('WHEN ACCOUNTING opens the planner THEN menu entry is gone, no access shown, no planner request', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests = await openPlannerAs(page, 'ACCOUNTING', 403)
    await expect(page.getByRole('status').filter({ hasText: deCommon.access.none })).toBeVisible()
    await expect(page.locator('nav a[href="/workshop/planner"]')).toHaveCount(0)
    await expect(page.getByText(deWorkshop.planner.page.noBaysTitle)).toHaveCount(0)
    await expect(page.getByRole('button', { name: deWorkshop.planner.page.createOrder })).toHaveCount(0)
    expect(requests).toEqual([])
    expect(errors).toEqual([])
    await testInfo.attach('workshop-planner-accounting-no-access-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the planner API fails for ADMIN THEN an error with retry shows, not the no-bays state', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await openPlannerAs(page, 'ADMIN', 500)
    await expect(page.getByRole('heading', { name: DE_WORKSHOP.planner.page.title })).toBeVisible()
    const alert = page.getByRole('alert').filter({ hasText: deWorkshop.planner.page.loadError })
    await expect(alert).toBeVisible()
    await expect(alert.getByRole('button', { name: deCommon.actions.retry })).toBeVisible()
    await expect(page.getByText(deWorkshop.planner.page.noBaysTitle)).toHaveCount(0)
    await testInfo.attach('workshop-planner-load-error-de', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
