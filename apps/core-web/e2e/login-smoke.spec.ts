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

    test(`WHEN the app boots and /login is opened THEN the login card renders without console errors (${viewport.name})`, async ({ page }, testInfo) => {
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
  })
}
