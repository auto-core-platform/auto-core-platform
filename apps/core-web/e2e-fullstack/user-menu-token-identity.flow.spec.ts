import { expect, test } from '@playwright/test'
import { E2E_TEST_SIGN_IN_EVENT, resolveE2ETestTokenIdentity } from '../src/auth/e2e-test-token-user.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'

test.describe('Full-stack user menu identity (AUT-1270)', () => {
  test('the user menu shows the admin token user, then the TECH token user', async ({ page }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const admin = resolveE2ETestTokenIdentity(fixture.authToken)
    const tech = resolveE2ETestTokenIdentity(fixture.mechanicAuthToken)
    if (!admin.email || !tech.email) throw new Error('The full-stack test tokens carry no e-mail claim.')
    expect(tech.email).not.toBe(admin.email)

    await gotoWithReadySession(page, '/customers')
    const adminMenu = page.getByRole('button', { name: admin.email })
    await expect(adminMenu).toBeVisible()
    await expect(page.getByRole('button', { name: 'e2e-fullstack@auto.core.test' })).toHaveCount(0)
    await testInfo.attach('user-menu-admin-token-user-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // The harness has no Firebase; the sign-in seam switches the shell to the TECH token's identity.
    await page.evaluate(
      ({ eventName, user }) => {
        window.dispatchEvent(new CustomEvent(eventName, { detail: user }))
      },
      { eventName: E2E_TEST_SIGN_IN_EVENT, user: tech },
    )
    await expect(page.getByRole('button', { name: tech.email })).toBeVisible()
    await expect(adminMenu).toHaveCount(0)
    await testInfo.attach('user-menu-tech-token-user-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
