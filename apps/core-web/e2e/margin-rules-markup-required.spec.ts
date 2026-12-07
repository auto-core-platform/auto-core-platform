import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const copy = deSettings.marginRules

async function openCreateDialog(page: Page, posts: unknown[]) {
  await mockCommonSettingsApi(page)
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
      await openCreateDialog(page, posts)
      await page.getByRole('button', { name: copy.form.create }).click()
      await expect(page.getByText(copy.form.markupRequired)).toBeVisible()
      expect(posts).toHaveLength(0)
      await testInfo.attach(`margin-rule-markup-required-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('0 % markup: confirmation first, then saved', async ({ page }, testInfo) => {
      const posts: unknown[] = []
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
    })
  })
}
