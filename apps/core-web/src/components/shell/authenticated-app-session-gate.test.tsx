import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'

vi.mock('@/components/shell/AuthSessionRevokedRedirect', () => ({
  AuthSessionRevokedRedirect: () => <div data-testid="session-revoked-redirect" />,
}))

import type { AuthSession } from '@/api/auth-session'
import { resolveAuthenticatedSessionGate } from '@/components/shell/authenticated-app-session-gate'
import { createHttpError } from '@/lib/error-utils'

registerGermanUiForTests()

const sessionFixture: AuthSession = {
  userId: 'user-1',
  email: 'testauto@auto.core.at',
  activeTenant: {
    id: 'tenant-a',
    name: 'Auto Core Vienna',
    slug: 'vienna',
  },
  activeRole: 'ADMIN',
  memberships: [],
  activeSiteId: null,
  locale: null,
  effectiveLocale: 'de',
  defaultLocale: 'de',
  formatLocale: 'de-AT',
  effectiveCapabilities: null,
  bankReconciliationEnabled: false,
  tyreQrScanEnabled: false,
  tyrePrepareListEnabled: false,
  tyreStorageReceiptEnabled: false,
}

describe('resolveAuthenticatedSessionGate', () => {
  it('shows the demo rejection screen for a 401 with an invalid demo grant message', () => {
    const signOutUser = vi.fn()
    const gate = resolveAuthenticatedSessionGate(
      {
        isError: true,
        error: createHttpError(
          'Demo sign-in link is missing, expired, or already used.',
          401,
        ),
        data: sessionFixture,
      },
      signOutUser,
    )

    render(<>{gate}</>)

    expect(
      screen.getByRole('heading', { name: 'Demo-Zugang nicht verfügbar' }),
    ).toBeInTheDocument()
    expect(signOutUser).not.toHaveBeenCalled()
  })

  it('shows demo rejection when the translated HTTP error carries the grant code', () => {
    const gate = resolveAuthenticatedSessionGate(
      {
        isError: true,
        error: createHttpError('Demo-Zugang nicht verfügbar.', 401, {
          code: 'LANDING_DEMO_SIGN_IN_GRANT_INVALID',
        }),
        data: undefined,
      },
      vi.fn(),
    )

    render(<>{gate}</>)

    expect(screen.getByRole('heading', { name: 'Demo-Zugang nicht verfügbar' })).toBeInTheDocument()
  })

  it('shows the tenant-inactive notice for a TENANT_INACTIVE 401 instead of revoking the session', () => {
    const signOutUser = vi.fn()
    const gate = resolveAuthenticatedSessionGate(
      {
        isError: true,
        error: createHttpError('The tenant of this account is deactivated.', 401, {
          code: 'TENANT_INACTIVE',
        }),
        data: undefined,
      },
      signOutUser,
    )

    render(<>{gate}</>)

    expect(screen.getByRole('heading', { name: 'Zugang deaktiviert' })).toBeInTheDocument()
    expect(screen.queryByTestId('session-revoked-redirect')).not.toBeInTheDocument()
    screen.getByRole('button', { name: 'Abmelden' }).click()
    expect(signOutUser).toHaveBeenCalledTimes(1)
  })

  it('routes a plain 401 to session revocation instead of the demo rejection screen', () => {
    const gate = resolveAuthenticatedSessionGate(
      {
        isError: true,
        error: createHttpError('Unauthorized', 401),
        data: sessionFixture,
      },
      vi.fn(),
    )

    render(<>{gate}</>)

    expect(screen.getByTestId('session-revoked-redirect')).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Demo-Zugang nicht verfügbar' }),
    ).not.toBeInTheDocument()
  })
})
