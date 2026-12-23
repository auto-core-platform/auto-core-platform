import { test as base, type BrowserContext, type Page, type TestInfo } from 'playwright/test'
import { UNMOCKED_API_ANNOTATION, recordUnmockedApi } from './unmocked-api'

/**
 * Stands in for '@playwright/test' during the UI burn-in: tsconfig.burn-in.json maps the import, so the specs stay
 * unchanged and normal runs never load this file. It imports 'playwright/test', the same module under its unmapped name.
 *
 * Pages of the test's own context are slowed down, popups included. Contexts a spec opens itself with
 * browser.newContext() keep full speed, and their unmocked /api requests are not recorded.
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
  context: async ({ context }: { context: BrowserContext }, provide: (context: BrowserContext) => Promise<void>, testInfo: TestInfo) => {
    const unmockedApi = recordUnmockedApi(context)
    // A popup can close before the command arrives. For the main page the fixture below awaits the same promise and fails.
    context.on('page', (page) => void throttle(page).catch(() => undefined))
    await provide(context)
    for (const description of await unmockedApi.settle()) testInfo.annotations.push({ type: UNMOCKED_API_ANNOTATION, description })
  },
  page: async ({ page }: { page: Page }, provide: (page: Page) => Promise<void>) => {
    await throttle(page)
    await provide(page)
  },
})
