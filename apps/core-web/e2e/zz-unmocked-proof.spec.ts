import { expect, test } from '@playwright/test'

// Temporary proof for the burn-in, removed by the next commit.
test.describe('unmocked API proof', () => {
  test.beforeEach(async ({ page }) => {
    // An empty page of the app's origin: only the requests below.
    await page.route('**/proof.html', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>proof</h1>' }))
    await page.goto('/proof.html')
  })

  test('unmocked, the test ends before the 502 arrives', async ({ page }) => {
    await page.evaluate(() => void fetch('/api/proof/unmocked?secret=1').catch(() => undefined))
    await expect(page.getByRole('heading', { name: 'proof' })).toBeVisible()
  })

  test('the route handler passes only the POST on', async ({ page }) => {
    await page.route('**/api/proof/continued', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: {} }) : route.continue()))
    await page.evaluate(async () => {
      await fetch('/api/proof/continued')
      await fetch('/api/proof/continued', { method: 'POST' })
    })
  })

  test('502 mocked on purpose, and a shell default', async ({ page }) => {
    await page.route('**/api/proof/mocked-502', (route) => route.fulfill({ status: 502 }))
    const statuses = await page.evaluate(async () => [(await fetch('/api/proof/mocked-502')).status, (await fetch('/api/hr/leave/pending')).status])
    expect(statuses).toEqual([502, 200])
  })
})
