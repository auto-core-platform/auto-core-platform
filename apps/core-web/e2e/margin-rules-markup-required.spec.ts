import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const copy = deSettings.marginRules

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function openCreateDialog(page: Page, posts: unknown[]) {
  await mockCommonSettingsApi(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      posts.push(request.postDataJSON())
      return route.fulfill({ ...json({ id: 'new' }), status: 201 })
    }
    return route.fulfill(json(request.url().includes('threshold') ? { thresholdPercent: 10 } : []))
  })
  await new AutoCorePage(page, '').navigate('/settings/margin-rules')
  await page.getByRole('button', { name: copy.createButton }).first().click()
  await page.getByLabel(/^Bezeichnung/).fill('Ohne Aufschlag')
}

for (const { width, height } of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Margin rule markup required (AUT-2176) at ${width}px`, () => {
    test.use({ viewport: { width, height } })

    test('no markup and no RRP: field error, nothing is sent', async ({ page }, testInfo) => {
      const posts: unknown[] = []
      const problems = watchForErrors(page)
      await openCreateDialog(page, posts)
      await page.getByRole('button', { name: copy.form.create }).click()
      await expect(page.getByText(copy.form.markupRequired)).toBeVisible()
      expect(posts).toHaveLength(0)
      expect(problems).toEqual([])
      await testInfo.attach(`margin-rule-markup-required-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('0 % markup: confirmation first, then saved', async ({ page }, testInfo) => {
      const posts: unknown[] = []
      const problems = watchForErrors(page)
      await openCreateDialog(page, posts)
      await page.getByLabel(/^Aufschlag/).fill('0')
      await page.getByRole('button', { name: copy.form.create }).click()
      await expect(page.getByText(copy.zeroMarkup.title)).toBeVisible()
      expect(posts).toHaveLength(0)
      await testInfo.attach(`margin-rule-zero-markup-confirm-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.getByRole('button', { name: copy.zeroMarkup.confirm }).click()
      await expect.poll(() => posts.length).toBe(1)
      await expect(page.getByText(copy.zeroMarkup.title)).toBeHidden()
      expect(problems).toEqual([])
    })
  })
}
