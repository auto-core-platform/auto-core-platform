import '@testing-library/jest-dom/vitest'
import { afterEach, beforeAll, beforeEach } from 'vitest'
import { changeUiLanguage, ensureNamespaceLoaded, initI18n } from '@/lib/i18n'
import type { AppNamespace } from '@/lib/i18n/constants'
import './setup-dom-mocks'

const vitestScopeContext = { scopeContext: 'vitest-sc', scopeContextDigest: 'vitest-digest' }

const PRELOADED_TEST_NAMESPACES: readonly AppNamespace[] = [
  'workshop',
  'sales',
  'vehicles',
  'customers',
  'vehicleStock',
  'finance',
  'inventory',
  'hr',
  'reports',
  'platform',
  'settings',
  'agent',
]

beforeAll(async () => {
  await initI18n({ language: 'de' })
  await Promise.all(PRELOADED_TEST_NAMESPACES.map((namespace) => ensureNamespaceLoaded(namespace)))
})

beforeEach(async () => {
  const { resetScopeContextClientForTests, seedValidatedScopeContextForTests } = await import('@/auth/scope-context-client')
  const { resetCursorRecoveryForTests } = await import('@/api/cursor-recovery')
  resetScopeContextClientForTests()
  // Episodes are keyed by the counter, which the reset sets back to 0: a latch from an earlier file must not leak in.
  resetCursorRecoveryForTests()
  seedValidatedScopeContextForTests(vitestScopeContext)
})

afterEach(async () => {
  const { resetScopeContextClientForTests } = await import('@/auth/scope-context-client')
  resetScopeContextClientForTests()
  await changeUiLanguage('de')
})
