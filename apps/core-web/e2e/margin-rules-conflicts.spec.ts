import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const copy = deSettings.marginRules

const base = {
  tenant_id: 't1',
  brand_id: null,
  brand: null,
  revenue_group_id: null,
  revenue_group: null,
  cost_min: null,
  cost_max: null,
  markup_percent: 20,
  use_supplier_rrp: false,
  rounding: 'NONE',
  is_active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}
const rules = [
  { ...base, id: 'r5', name: 'Ohne Aufschlag', priority: 5, markup_percent: 0 },
  { ...base, id: 'r10a', name: 'Kleinteile', priority: 10, cost_min: 0, cost_max: 10, markup_percent: 60 },
  { ...base, id: 'r10b', name: 'Gleiche Prio', priority: 10 },
  { ...base, id: 'r20', name: 'Teile Standard', priority: 20, cost_min: 10, cost_max: 100, markup_percent: 35 },
]

function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function openRules(page: Page, list: unknown[], posts: unknown[] = []) {
  await mockCommonSettingsApi(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      posts.push(request.postDataJSON())
      return route.fulfill({ ...json({ id: 'new' }), status: 201 })
    }
    return route.fulfill(json(request.url().includes('threshold') ? { thresholdPercent: 10 } : list))
  })
  await new AutoCorePage(page, '').navigate('/settings/margin-rules')
}

for (const { width, height } of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Margin rule conflicts (AUT-2177) at ${width}px`, () => {
    test.use({ viewport: { width, height } })

    test('covered rules, shared priority and half-open ranges are marked in the list', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await openRules(page, rules)
      await expect(page.getByText(copy.costRange.all).first()).toBeVisible()
      await expect(page.getByTestId('margin-rule-shadowed')).toHaveCount(3)
      await page.getByTestId('margin-rule-shadowed').first().scrollIntoViewIfNeeded()
      await expect(page.getByTestId('margin-rule-shared-priority')).toHaveCount(2)
      await expect(page.getByText(/bis unter/).first()).toBeVisible()
      expect(problems).toEqual([])
      await testInfo.attach(`margin-rule-conflicts-list-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('a taken priority is rejected and nothing is sent', async ({ page }, testInfo) => {
      const posts: unknown[] = []
      const problems = watchForErrors(page)
      await openRules(page, rules, posts)
      await page.getByRole('button', { name: copy.createButton }).first().click()
      await page.getByLabel(/^Bezeichnung/).fill('Doppelt')
      await page.getByLabel(/^Aufschlag/).fill('10')
      await page.getByRole('spinbutton', { name: /^Priorität/ }).fill('10')
      await page.getByRole('button', { name: copy.form.create }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'Priorität 10 ist schon vergeben' })).toBeVisible()
      expect(posts).toHaveLength(0)
      expect(problems).toEqual([])
      await testInfo.attach(`margin-rule-priority-taken-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('empty list shows the empty state without conflict markers', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await openRules(page, [])
      await expect(page.getByText(copy.empty)).toBeVisible()
      await expect(page.getByTestId('margin-rule-shadowed')).toHaveCount(0)
      expect(problems).toEqual([])
      await testInfo.attach(`margin-rule-conflicts-empty-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
