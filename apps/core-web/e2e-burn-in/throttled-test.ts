import { test as base, type BrowserContext, type Page } from 'playwright/test'

/**
 * Stands in for '@playwright/test' during the UI burn-in: tsconfig.burn-in.json maps the import, so the specs stay
 * unchanged and normal runs never load this file. It imports 'playwright/test', the same module under its unmapped name.
 *
 * Pages of the test's own context are slowed down, popups included. Contexts a spec opens itself with
 * browser.newContext() keep full speed.
 */
export * from 'playwright/test'

export const CPU_SLOWDOWN = 3

const throttled = new WeakMap<Page, Promise<void>>()

function throttle(page: Page): Promise<void> {
  const pending = throttled.get(page) ?? sendThrottling(page)
  throttled.set(page, pending)
  return pending
}

async function sendThrottling(page: Page) {
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN })
}

export const test = base.extend({
  context: async ({ context }: { context: BrowserContext }, provide: (context: BrowserContext) => Promise<void>) => {
    // A popup can close before the command arrives. For the main page the fixture below awaits the same promise and fails.
    context.on('page', (page) => void throttle(page).catch(() => undefined))
    await provide(context)
  },
  page: async ({ page }: { page: Page }, provide: (page: Page) => Promise<void>) => {
    await throttle(page)
    await provide(page)
  },
})
