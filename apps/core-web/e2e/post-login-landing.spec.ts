import { expect, test, type Page } from '@playwright/test'

/**
 * AUT-2460: the landing page follows the role. Mechanics land in their queue, office roles on the
 * dashboard, at login and at "/". At phone width the mechanic top bar keeps its label and sign-out apart.
 */
const PHONE = { width: 375, height: 812 }
const DESKTOP = { width: 1280, height: 800 }
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function asRole(page: Page, role: string) {
  await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
}

async function mockBackground(page: Page) {
  await page.route('**/api/mechanic/queue*', (route) => route.fulfill(json({ data: [] })))
  await page.route('**/api/hr/me/clock*', (route) =>
    route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await page.route('**/api/me/sites*', (route) => route.fulfill(json([])))
  await page.route('**/api/saved-views*', (route) => route.fulfill(json({ data: [] })))
}

const cases = [
  { role: 'TECH', path: '/login', target: '/mechanic/queue', name: 'mechanic-login-lands-on-queue' },
  { role: 'TECH', path: '/', target: '/mechanic/queue', name: 'mechanic-root-lands-on-queue' },
  { role: 'ADMIN', path: '/login', target: '/dashboard', name: 'office-login-lands-on-dashboard' },
  { role: 'ADMIN', path: '/', target: '/dashboard', name: 'office-root-lands-on-dashboard' },
]

test.describe('Post-login landing by role (AUT-2460)', () => {
  for (const size of [PHONE, DESKTOP]) {
    for (const c of cases) {
      test(`${c.role} opening ${c.path} ends on ${c.target} at ${size.width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize(size)
        await asRole(page, c.role)
        await mockBackground(page)
        await page.goto(c.path)
        await expect(page).toHaveURL(new RegExp(`${c.target}$`))
        if (c.target === '/dashboard') {
          await expect(page.locator('#main-content').getByRole('heading', { level: 1 })).toBeVisible()
        } else {
          await expect(page.getByText('Mechaniker', { exact: true })).toBeVisible()
        }
        await expect(page).not.toHaveURL(/\/inventory/)
        await testInfo.attach(`${c.name}-de-${size.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  }

  test('a mechanic opening an office URL still sees the access-denied page', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await asRole(page, 'TECH')
    await mockBackground(page)
    await page.goto('/inventory')
    await expect(page).toHaveURL(/\/inventory$/)
    await expect(page.getByText('Bürozugang eingeschränkt')).toBeVisible()
    await testInfo.attach('mechanic-office-url-denied-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('mechanic top bar: label and sign-out do not touch at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await asRole(page, 'TECH')
    await mockBackground(page)
    await page.goto('/mechanic/queue')
    const label = page.locator('header').getByText('Mechaniker', { exact: true })
    const signOut = page.locator('header').getByRole('button', { name: 'Abmelden' })
    await expect(label).toBeVisible()
    await expect(signOut).toBeVisible()
    const a = (await label.boundingBox())!
    const b = (await signOut.boundingBox())!
    const apart = a.x + a.width + 4 <= b.x || b.x + b.width + 4 <= a.x || a.y + a.height + 4 <= b.y || b.y + b.height + 4 <= a.y
    expect(apart).toBe(true)
    await testInfo.attach('mechanic-topbar-apart-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
