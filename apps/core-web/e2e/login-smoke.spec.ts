import { test, expect } from '@playwright/test'
import { DE_SHELL } from './helpers/de-shell'

// AUT-714: boots the real firebase/app + firebase/auth modules (fake config on the dev server) so a
// duplicated @firebase/app ("Component auth has not been registered yet") shows up as a console error.
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]

for (const viewport of VIEWPORTS) {
  test.describe(`Login smoke ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test(`WHEN the app boots and /login is opened THEN the login card renders without console errors (${viewport.name})`, { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
      const consoleErrors: string[] = []
      page.on('pageerror', (error) => consoleErrors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text())
      })

      await page.route('**/src/lib/runtime-flags.ts*', async (route) => {
        const response = await route.fetch()
        let text = await response.text()
        text = text.replace('import.meta.env.VITE_E2E_SKIP_AUTH === "true"', 'false')
        text = text.replace("import.meta.env.VITE_E2E_SKIP_AUTH === 'true'", 'false')
        await route.fulfill({ response, body: text })
      })
      await page.route('**/identitytoolkit.googleapis.com/**', (route) => route.abort())
      await page.route('**/securetoken.googleapis.com/**', (route) => route.abort())

      await page.goto('/login')

      await expect(page.getByLabel(DE_SHELL.login.email)).toBeVisible({ timeout: 10000 })
      await expect(page.getByLabel(DE_SHELL.login.password)).toBeVisible()
      await expect(page.getByRole('button', { name: DE_SHELL.login.signIn })).toBeVisible()

      const firebaseErrors = consoleErrors.filter((text) => /firebase|component auth|registered/i.test(text))
      expect(firebaseErrors).toEqual([])

      await testInfo.attach(`login-smoke-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN a signed-out user opens a tyre label URL THEN login keeps it as the way back (${viewport.name}) (AUT-1136)`, { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
      const labelPath = '/workshop/tyre-storage/3f2a9c1e-5b7d-4e86-9a10-c2d4e6f80a1b'
      await page.route('**/src/lib/runtime-flags.ts*', async (route) => {
        const response = await route.fetch()
        let text = await response.text()
        text = text.replace('import.meta.env.VITE_E2E_SKIP_AUTH === "true"', 'false')
        text = text.replace("import.meta.env.VITE_E2E_SKIP_AUTH === 'true'", 'false')
        await route.fulfill({ response, body: text })
      })
      await page.route('**/identitytoolkit.googleapis.com/**', (route) => route.abort())
      await page.route('**/securetoken.googleapis.com/**', (route) => route.abort())

      await page.goto(labelPath)

      await expect(page).toHaveURL(/\/login$/)
      await expect(page.getByLabel(DE_SHELL.login.email)).toBeVisible({ timeout: 10000 })
      const from = await page.evaluate(
        () => (history.state as { usr?: { from?: { pathname?: string } } } | null)?.usr?.from?.pathname,
      )
      expect(from).toBe(labelPath)
      await testInfo.attach(`tyre-scan-signed-out-login-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN login is opened THEN (AUT-2270) the root is one viewport tall and sign-in is reachable (${viewport.name})`, async ({ page }, testInfo) => {
      await page.route('**/src/lib/runtime-flags.ts*', async (route) => {
        const response = await route.fetch()
        let text = await response.text()
        text = text.replace('import.meta.env.VITE_E2E_SKIP_AUTH === "true"', 'false')
        text = text.replace("import.meta.env.VITE_E2E_SKIP_AUTH === 'true'", 'false')
        await route.fulfill({ response, body: text })
      })
      await page.route('**/identitytoolkit.googleapis.com/**', (route) => route.abort())
      await page.route('**/securetoken.googleapis.com/**', (route) => route.abort())
      await page.goto('/login')

      const signIn = page.getByRole('button', { name: DE_SHELL.login.signIn })
      await expect(signIn).toBeVisible({ timeout: 10000 })
      await signIn.scrollIntoViewIfNeeded()
      const metrics = await page.locator('div.min-h-dvh').first().evaluate((el) => ({
        minHeight: getComputedStyle(el).minHeight,
        height: el.getBoundingClientRect().height,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }))
      expect(metrics.minHeight).toBe(`${viewport.height}px`)
      expect(metrics.height).toBeGreaterThanOrEqual(viewport.height)
      expect(metrics.overflowX).toBeLessThanOrEqual(0)
      await testInfo.attach(`dvh-login-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
