import { expect, request, test } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { authHeaders } from './workshop-checkout-invoice.flow.support.ts'

/**
 * AUT-2675: advisor B's open customer detail shows a note that advisor A creates, changes and deletes without reload
 * (CUSTOMER_NOTE event: type and customer id only, never the note text).
 */
for (const viewport of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`advisor B's open customer detail follows a note created, changed and deleted by advisor A without reload at ${viewport.name} px`, async ({ browser }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const headers = authHeaders(fixture)
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
    const advisorB = await context.newPage()
    const advisorA = await request.newContext({ baseURL: `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}` })
    const stamp = Date.now().toString().slice(-6)
    const firstText = `Pilot customer note ${stamp}`
    const changedText = `Pilot customer note changed ${stamp}`
    const base = `/api/customers/${fixture.customerId}/notes`
    let noteId = ''
    try {
      await advisorB.goto(`/customers/${fixture.customerId}`)
      const list = advisorB.getByTestId('customer-notes-card')
      await expect(list).toBeVisible()
      await advisorB.evaluate(() => {
        ;(window as unknown as { __noReload?: boolean }).__noReload = true
      })

      const created = await advisorA.post(base, { headers, data: { body: firstText } })
      expect(created.ok(), await created.text()).toBeTruthy()
      noteId = ((await created.json()) as { id: string }).id
      const item = advisorB.getByTestId(`customer-note-item-${noteId}`)
      await expect(item).toContainText(firstText, { timeout: 20_000 })
      await item.scrollIntoViewIfNeeded()
      await testInfo.attach(`customer-note-created-without-reload-de-${viewport.name}`, {
        body: await advisorB.screenshot(),
        contentType: 'image/png',
      })

      const changed = await advisorA.patch(`${base}/${noteId}`, { headers, data: { body: changedText } })
      expect(changed.ok(), await changed.text()).toBeTruthy()
      await expect(item).toContainText(changedText, { timeout: 20_000 })
      await item.scrollIntoViewIfNeeded()
      await testInfo.attach(`customer-note-changed-without-reload-de-${viewport.name}`, {
        body: await advisorB.screenshot(),
        contentType: 'image/png',
      })

      const deleted = await advisorA.delete(`${base}/${noteId}`, { headers })
      expect(deleted.ok(), await deleted.text()).toBeTruthy()
      noteId = ''
      await expect(item).toHaveCount(0, { timeout: 20_000 })
      await list.scrollIntoViewIfNeeded()
      await testInfo.attach(`customer-note-deleted-without-reload-de-${viewport.name}`, {
        body: await advisorB.screenshot(),
        contentType: 'image/png',
      })

      expect(await advisorB.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
    } finally {
      if (noteId) await advisorA.delete(`${base}/${noteId}`, { headers })
      await advisorA.dispose()
      await context.close()
    }
  })
}
