import { test as base, type Browser, type BrowserContext, type TestInfo } from '@playwright/test'
import { recordUnmockedApi } from '../../e2e-burn-in/unmocked-api'

/**
 * Import `test`, `expect` and the types from here instead of '@playwright/test'. A test then fails in every run when the app
 * sends an /api request without a mock, also when the test body passed. See "Writing a new spec" in e2e/README.md.
 */
export * from '@playwright/test'

type StrictOptions = {
  /** Requests that this test leaves without a backend on purpose, by exact method and path: `['GET /api/inventory']`. */
  allowUnmockedApi: string[]
}
type StrictFixtures = { _unmockedApi: { settle: () => Promise<string[]> } }

function describeUnmockedApi(requests: string[]) {
  const path = requests[0].split(' ')[1]
  return [
    `No mock for ${requests.join(', ')}`,
    '',
    'The UI tests have no backend: the web server answers these requests with 502 at some point, and the test becomes flaky.',
    `- Mock them before page.goto(): await page.route('**${path}', (route) => route.fulfill({ json: ... }))`,
    '- A mock that ignores a method or path must call route.fallback() or answer it, not route.continue().',
    '- A GET that the app shell sends on every page: add its empty answer to vite-plugins/e2e-shell-api-defaults.ts.',
    `- Only if the test is about the missing backend: test.use({ allowUnmockedApi: ['${requests[0]}'] })`,
  ].join('\n')
}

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
      if (unmocked.length > 0 && testInfo.status !== 'skipped') throw new Error(describeUnmockedApi(unmocked))
    },
    { auto: true },
  ],

  // The recorder has to wait while the pages are still open.
  context: async ({ context, _unmockedApi }, provide) => {
    await provide(context)
    await _unmockedApi.settle()
  },
})
