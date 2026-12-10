import { test, expect, type Page } from '@playwright/test'
import { gotoWithReadySession } from './harness.ts'

// Pre-existing app-shell React warning, not part of this flow (same as vendor-create-without-brand).
const KNOWN_SHELL_WARNING = 'Encountered a script tag while rendering React component'
const OLD_STREET = 'Hauptstraße 1'
const NEW_STREET = 'Mariahilfer Straße 99'

async function saveSellerField(page: Page, id: string, value: string) {
  // The seeded seller may already hold this value: an unchanged field triggers no save.
  if ((await page.locator(id).inputValue()) === value) return
  const saved = page.waitForResponse(
    (res) => /\/api\/legal-entities\/[^/]+$/.test(res.url()) && res.request().method() === 'PATCH',
  )
  await page.locator(id).fill(value)
  expect((await saved).ok()).toBe(true)
}

for (const viewport of [
  { label: 'desktop', width: 1280, height: 900 },
  { label: '375', width: 375, height: 800 },
]) {
  test.describe(`Full-stack footer stale hint (AUT-1656) ${viewport.label}`, () => {
    test(`address change flags the old footer address with a jump to the field, no console or network errors (${viewport.label})`, async ({
      page,
    }, testInfo) => {
      const consoleErrors: string[] = []
      const failedResponses: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error' && !msg.text().startsWith(KNOWN_SHELL_WARNING)) consoleErrors.push(msg.text())
      })
      page.on('pageerror', (error) => consoleErrors.push(error.message))
      page.on('response', (res) => {
        if (res.url().includes('/api/') && res.status() >= 400) {
          failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
        }
      })

      // The shell shows the tenant name only on desktop widths: wait for the session there, then resize.
      await gotoWithReadySession(page, '/settings/legal-entities')
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const footerField = page.locator('#brand-footer-text')
      const invoiceData = page.getByRole('link', { name: 'Rechnungsdaten' })
      const branding = page.getByRole('link', { name: 'Briefpapier' })

      // Seller data and a footer that was composed from it.
      await saveSellerField(page, '#seller-street', OLD_STREET)
      await saveSellerField(page, '#seller-zip', '1010')
      await saveSellerField(page, '#seller-city', 'Wien')
      const name = await page.locator('#seller-name').inputValue()
      await branding.click()
      await expect(footerField).toBeVisible()
      await footerField.fill(`${name} · ${OLD_STREET} · 1010 Wien · UID ATU12345678`)
      await expect(page.getByTestId('brand-footer-stale-hint')).toHaveCount(0)

      // The user moves: the footer still holds the old address.
      await invoiceData.click()
      await saveSellerField(page, '#seller-street', NEW_STREET)
      await branding.click()
      const hint = page.getByTestId('brand-footer-stale-hint')
      await expect(hint).toBeVisible()
      await expect(hint).toContainText('Fußtext enthält noch alte Firmendaten.')
      const adjust = hint.getByRole('button', { name: 'Jetzt anpassen' })
      await expect(adjust).toBeVisible()
      await adjust.scrollIntoViewIfNeeded()
      await testInfo.attach(`footer-stale-hint-fullstack-de-${viewport.label}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await adjust.click()
      await expect(footerField).toBeFocused()

      // Adjusting the footer clears the hint.
      await footerField.fill(`${name} · ${NEW_STREET} · 1010 Wien · UID ATU12345678`)
      await expect(hint).toHaveCount(0)
      await footerField.scrollIntoViewIfNeeded()
      await testInfo.attach(`footer-stale-hint-cleared-fullstack-de-${viewport.label}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])
    })
  })
}
