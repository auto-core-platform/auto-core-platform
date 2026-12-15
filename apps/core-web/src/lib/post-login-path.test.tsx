import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { PostLoginRedirect, resolveLandingPath, RoleLandingRedirect } from './post-login-path'

const state = vi.hoisted(() => ({ role: 'ADMIN' as string | null, pending: false, failed: false }))
vi.mock('@/access/use-access', async () => {
  const { NO_ACCESS: none } = await import('@/access/access')
  return {
    useAccess: () =>
      state.failed
        ? { ...none, failed: true }
        : state.pending
          ? none
          : accessForRole(state.role as FixtureRole | null),
  }
})
const sessionState = vi.hoisted(() => ({
  value: { isPending: false, isError: false, data: { activeTenant: { id: 't' } } } as {
    isPending: boolean
    isError: boolean
    data: { activeTenant: unknown } | undefined
  },
}))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => sessionState.value }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'u1', email: 'a@b.c' } }) }))
vi.mock('@/access/AccessLoadFailed', () => ({ AccessLoadFailed: () => <div>Access failed</div> }))

afterEach(() => {
  cleanup()
  state.pending = false
  state.failed = false
})

function renderRedirect(role: string, from?: string) {
  state.role = role
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<RoleLandingRedirect from={from} />} />
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  )
}

function LocationProbe() {
  return <div data-testid="landing">{useLocation().pathname}</div>
}

describe('resolveLandingPath (AUT-2460)', () => {
  it('mechanic without stored target lands in the queue', () => {
    expect(resolveLandingPath(true)).toBe('/mechanic/queue')
  })
  it('mechanic keeps an allowed stored target', () => {
    expect(resolveLandingPath(true, '/mechanic/leave')).toBe('/mechanic/leave')
  })
  it('mechanic with an office stored target lands in the queue', () => {
    expect(resolveLandingPath(true, '/inventory')).toBe('/mechanic/queue')
  })
  it('office without stored target lands on the dashboard, not the queue', () => {
    expect(resolveLandingPath(false)).toBe('/dashboard')
  })
  it('office keeps an allowed stored target', () => {
    expect(resolveLandingPath(false, '/customers')).toBe('/customers')
  })
  it('office with a mechanic stored target lands on the dashboard', () => {
    expect(resolveLandingPath(false, '/mechanic/queue')).toBe('/dashboard')
  })
  it('an unknown stored target is ignored', () => {
    expect(resolveLandingPath(false, '/no-such-page')).toBe('/dashboard')
    expect(resolveLandingPath(true, '/no-such-page')).toBe('/mechanic/queue')
  })
})

describe('RoleLandingRedirect (AUT-2460)', () => {
  it('sends a mechanic login without target to the queue', () => {
    renderRedirect('TECH')
    expect(screen.getByTestId('landing')).toHaveTextContent('/mechanic/queue')
  })
  it('sends an office login without target to the dashboard', () => {
    renderRedirect('ADMIN')
    expect(screen.getByTestId('landing')).toHaveTextContent('/dashboard')
  })
  it('sends an office login with an allowed stored target there', () => {
    renderRedirect('ADMIN', '/customers')
    expect(screen.getByTestId('landing')).toHaveTextContent('/customers')
  })
  it('sends a mechanic login with an office stored target to the queue', () => {
    renderRedirect('TECH', '/inventory')
    expect(screen.getByTestId('landing')).toHaveTextContent('/mechanic/queue')
  })
  it('shows a loader until the permissions answered', () => {
    state.pending = true
    renderRedirect('TECH')
    expect(screen.queryByTestId('landing')).not.toBeInTheDocument()
  })
  it('shows the load error instead of guessing a landing page', () => {
    state.failed = true
    renderRedirect('ADMIN')
    expect(screen.getByText('Access failed')).toBeInTheDocument()
  })
})

describe('PostLoginRedirect (AUT-2460)', () => {
  function renderPostLogin(from?: string) {
    return render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<PostLoginRedirect from={from} />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  afterEach(() => {
    sessionState.value = { isPending: false, isError: false, data: { activeTenant: { id: 't' } } }
  })

  it('waits for the role when the session has an active tenant', () => {
    state.role = 'TECH'
    renderPostLogin()
    expect(screen.getByTestId('landing')).toHaveTextContent('/mechanic/queue')
  })
  it('keeps the old flow when the session call failed', () => {
    sessionState.value = { isPending: false, isError: true, data: undefined }
    renderPostLogin('/platform/tenants')
    expect(screen.getByTestId('landing')).toHaveTextContent('/platform/tenants')
  })
  it('goes to the root without a tenant and without a stored target', () => {
    sessionState.value = { isPending: false, isError: false, data: { activeTenant: null } }
    renderPostLogin()
    expect(screen.getByTestId('landing')).toHaveTextContent('/')
  })
})
