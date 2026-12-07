import type { Page } from '@playwright/test'

/** Wait until the German locale bundle for a namespace is loaded in the active document (best-effort on timeout). */
export async function waitForDeNamespace(page: Page, namespace: string, timeout = 15_000) {
  const deadline = Date.now() + timeout
  const expected = `de:${namespace}`

  while (Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now())
    try {
      await page.waitForFunction(
        (target) => {
          const raw = document.documentElement?.dataset?.i18nLoaded ?? ''
          return raw.split(',').includes(target)
        },
        expected,
        { timeout: remaining },
      )
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const isNavigationReset =
        (message.includes('Execution context was destroyed') || message.includes('navigation')) &&
        !message.includes('Target closed') &&
        !message.includes('Target page, context or browser has been closed')
      if (!isNavigationReset) {
        return
      }
      const waitRemaining = Math.max(1, deadline - Date.now())
      await page.waitForLoadState('domcontentloaded', { timeout: waitRemaining }).catch(() => {})
    }
  }
}
