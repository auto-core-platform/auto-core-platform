import { expect, request, test } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { authHeaders } from './workshop-checkout-invoice.flow.support.ts'

/** AUT-2605: a second tab shows a renamed bay without reload (BAY event with entityId, mapped to the bay queries). */
for (const viewport of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`advisor B's open bay list shows a bay renamed by advisor A without reload at ${viewport.name} px`, async ({ browser }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const headers = authHeaders(fixture)
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
    const pageB = await context.newPage()
    const advisorA = await request.newContext({ baseURL: `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}` })
    const stamp = Date.now().toString().slice(-6)
    const oldName = `Pilot customer bay ${stamp}`
    const newName = `Pilot customer bay renamed ${stamp}`
    let bayId = ''
    try {
      const created = await advisorA.post('/api/bays', { headers, data: { name: oldName } })
      expect(created.ok(), await created.text()).toBeTruthy()
      bayId = ((await created.json()) as { id: string }).id

      await pageB.goto('/settings/bays')
      await expect(pageB.getByText(oldName, { exact: true }).first()).toBeVisible()
      await pageB.evaluate(() => {
        ;(window as unknown as { __bayNoReload?: boolean }).__bayNoReload = true
      })

      const renamed = await advisorA.patch(`/api/bays/${bayId}`, { headers, data: { name: newName } })
      expect(renamed.ok(), await renamed.text()).toBeTruthy()

      await expect(pageB.getByText(newName, { exact: true }).first()).toBeVisible({ timeout: 20_000 })
      await expect(pageB.getByText(oldName, { exact: true })).toHaveCount(0)
      // The page was never reloaded: the in-page flag set before the rename is still there.
      expect(await pageB.evaluate(() => (window as unknown as { __bayNoReload?: boolean }).__bayNoReload)).toBe(true)
      await testInfo.attach(`bay-renamed-without-reload-de-${viewport.name}`, {
        body: await pageB.screenshot(),
        contentType: 'image/png',
      })
    } finally {
      // The fixture tenant is shared: a second active bay would make the Cmd+K command flow's bay ambiguous.
      if (bayId) await advisorA.patch(`/api/bays/${bayId}`, { headers, data: { isActive: false } })
      await advisorA.dispose()
      await context.close()
    }
  })
}
