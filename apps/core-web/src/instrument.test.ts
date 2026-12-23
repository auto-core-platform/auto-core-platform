import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const init = vi.hoisted(() => vi.fn())

vi.mock('@sentry/react', () => ({
  init,
  reactRouterV7BrowserTracingIntegration: vi.fn(() => ({ name: 'tracing' })),
  replayIntegration: vi.fn(() => ({ name: 'replay' })),
}))

const DSN = 'https://key@example.ingest.sentry.io/1'

describe('instrument', () => {
  beforeEach(() => {
    vi.resetModules()
    init.mockClear()
    vi.stubEnv('VITE_SENTRY_DSN', DSN)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    window.history.pushState({}, '', '/')
  })

  it.each([
    { path: '/approve/abc', calls: 0 },
    { path: '/book/my-shop', calls: 0 },
    { path: '/workshop/orders/1', calls: 1 },
  ])('initialises Sentry $calls time(s) on $path', async ({ path, calls }) => {
    window.history.pushState({}, '', path)

    await import('./instrument')

    expect(init).toHaveBeenCalledTimes(calls)
    if (calls > 0) {
      expect(init).toHaveBeenCalledWith(expect.objectContaining({ dsn: DSN }))
    }
  })

  it.each([
    { path: '/login?mode=signIn&oobCode=X', replay: false },
    { path: '/login', replay: true },
  ])('AUT-2739: records replay on $path: $replay', async ({ path, replay }) => {
    window.history.pushState({}, '', path)

    await import('./instrument')

    const names = init.mock.calls[0][0].integrations.map((integration: { name: string }) => integration.name)
    expect(names.includes('replay')).toBe(replay)
  })
})
