// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getE2ERealtimeToken,
  getE2ETestToken,
  isAgentSupervisionEnabled,
  isE2EAuthBypassEnabled,
  isE2ETestTokenAuthEnabled,
} from './runtime-flags'

describe('runtime-flags', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('does not enable test-token auth in production builds', () => {
    vi.stubEnv('MODE', 'production')
    vi.stubEnv('VITE_E2E_TEST_TOKEN', 'signed-test-jwt-token')

    expect(isE2ETestTokenAuthEnabled()).toBe(false)
    expect(getE2ETestToken()).toBeNull()
  })

  it('enables test-token auth only outside production when a token is configured', () => {
    vi.stubEnv('MODE', 'test')
    vi.stubEnv('VITE_E2E_TEST_TOKEN', 'signed-test-jwt-token')

    expect(isE2ETestTokenAuthEnabled()).toBe(true)
    expect(getE2ETestToken()).toBe('signed-test-jwt-token')
  })

  it('gives the browser a realtime token only with the test token, the realtime token and a non-production build', () => {
    vi.stubEnv('MODE', 'test')
    vi.stubEnv('VITE_E2E_REALTIME_TOKEN', ' member-token ')
    expect(getE2ERealtimeToken()).toBeNull()

    vi.stubEnv('VITE_E2E_TEST_TOKEN', 'signed-test-jwt-token')
    expect(getE2ERealtimeToken()).toBe('member-token')

    vi.stubEnv('VITE_E2E_REALTIME_TOKEN', '')
    expect(getE2ERealtimeToken()).toBeNull()

    vi.stubEnv('VITE_E2E_REALTIME_TOKEN', 'member-token')
    vi.stubEnv('MODE', 'production')
    expect(getE2ERealtimeToken()).toBeNull()
  })

  it('keeps mocked skip-auth separate from test-token auth', () => {
    vi.stubEnv('MODE', 'test')
    vi.stubEnv('VITE_E2E_SKIP_AUTH', 'true')
    vi.stubEnv('VITE_E2E_TEST_TOKEN', 'signed-test-jwt-token')

    expect(isE2EAuthBypassEnabled()).toBe(true)
    expect(isE2ETestTokenAuthEnabled()).toBe(true)
  })

  it('detects whether agent supervision feature flag is enabled', () => {
    vi.stubEnv('VITE_FEATURE_AGENT_SUPERVISION', 'true')
    expect(isAgentSupervisionEnabled()).toBe(true)

    vi.stubEnv('VITE_FEATURE_AGENT_SUPERVISION', 'false')
    expect(isAgentSupervisionEnabled()).toBe(false)

    vi.stubEnv('VITE_FEATURE_AGENT_SUPERVISION', '')
    expect(isAgentSupervisionEnabled()).toBe(false)
  })
})

