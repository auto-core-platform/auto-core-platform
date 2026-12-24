import { test as base, type Browser, type BrowserContext, type TestInfo } from '@playwright/test'
import { recordUnmockedApi } from '../../e2e-burn-in/unmocked-api'
import { describeUnmockedApi } from './unmocked-api-message'

/**
 * Import `test`, `expect` and the types from here instead of '@playwright/test'. A test then fails when the app sends an
 * /api request without a mock, also when the test body passed. See "Writing a new spec" in e2e/README.md.
 */
export * from '@playwright/test'

type StrictOptions = {
  /** Requests that this test leaves without a backend on purpose, by exact method and path: `['GET /api/inventory']`. */
  allowUnmockedApi: string[]
}
type StrictFixtures = { _unmockedApi: { settle: () => Promise<string[]> } }

export const test = base.extend<StrictOptions & StrictFixtures>({
  allowUnmockedApi: [[], { option: true }],

  // Watches the browser, so that contexts from browser.newContext() are covered like the one of the test.
  _unmockedApi: [
    async ({ browser, allowUnmockedApi }: { browser: Browser; allowUnmockedApi: string[] }, provide, testInfo: TestInfo) => {
      const recorders: ReturnType<typeof recordUnmockedApi>[] = []
      const watch = (context: BrowserContext) => void recorders.push(recordUnmockedApi(context))
      let settled: Promise<string[]> | undefined
      const settle = () => (settled ??= Promise.all(recorders.map((recorder) => recorder.settle())).then((lists) => lists.flat()))

      browser.on('context', watch)
      await provide({ settle })
      browser.off('context', watch)
      const unmocked = [...new Set(await settle())].filter((request) => !allowUnmockedApi.includes(request)).sort()
      if (unmocked.length > 0 && testInfo.status !== 'skipped') {
        const withQuery = new Set(recorders.flatMap((recorder) => [...recorder.withQuery]))
        throw new Error(describeUnmockedApi(unmocked, withQuery))
      }
    },
    { auto: true },
  ],

  // The recorder has to wait while the pages are still open.
  context: async ({ context, _unmockedApi }, provide) => {
    await provide(context)
    await _unmockedApi.settle()
  },
})
