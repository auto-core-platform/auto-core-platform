import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import axe from 'axe-core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { useAuthSession, type AuthSession } from '@/api/auth-session'
import { fetchWithAuth } from '@/api/client'
import { OnboardingChecklist } from './OnboardingChecklist'

vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const mockAccess = vi.hoisted(() => ({ role: null as 'OWNER' | 'ADMIN' | 'SALES' | 'TECH' | 'DEMO' | 'ACCOUNTING' | null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mockAccess.role) }))

const HEADING = 'Werkstatt einrichten'
const DISMISS_BUTTON = 'Onboarding-Checkliste ausblenden'
const STORAGE_KEY_PREFIX = 'acp:onboarding-checklist:dismissed:'

function sessionFor(activeRole: AuthSession['activeRole'], userId = 'user-1'): AuthSession {
  return {
    userId,
    email: `${userId}@example.com`,
    activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
    activeRole,
    activeSiteId: null,
    memberships: [],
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
}

function mockSession(session: AuthSession | undefined) {
  mockAccess.role = session?.activeRole ?? null
  vi.mocked(useAuthSession).mockReturnValue({ data: session } as ReturnType<typeof useAuthSession>)
}

type StepPath = '/api/customers' | '/api/vehicles' | '/api/inventory' | '/api/workshop/orders'

/** Mocks the four `?limit=1` list reads: a path in `filled` has one row, the others none, `failing` answers 500. */
function mockStepLists(filled: StepPath[] = [], failing: StepPath[] = []) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const path = String(url).split('?')[0] as StepPath
    if (failing.includes(path)) return new Response('{}', { status: 500 })
    const data = filled.includes(path) ? [{ id: 'row-1' }] : []
    return new Response(JSON.stringify({ data, meta: { nextCursor: null, hasNextPage: false } }), { status: 200 })
  })
}

function renderChecklist() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <main>
          <OnboardingChecklist />
        </main>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function findHeading() {
  return screen.findByRole('heading', { name: HEADING })
}

function queryHeading() {
  return screen.queryByRole('heading', { name: HEADING })
}

beforeEach(() => {
  window.localStorage.clear()
  mockStepLists()
})

afterEach(cleanup)

describe('OnboardingChecklist role gating', () => {
  it.each(['OWNER', 'ADMIN'] as const)('shows the checklist to %s', async (activeRole) => {
    mockSession(sessionFor(activeRole))
    renderChecklist()

    expect(await findHeading()).toBeInTheDocument()
  })

  it.each(['SALES', 'TECH'] as const)('hides the checklist from %s', (activeRole) => {
    mockSession(sessionFor(activeRole))
    renderChecklist()

    expect(queryHeading()).not.toBeInTheDocument()
  })

  it('renders nothing until the session has loaded', () => {
    mockSession(undefined)
    renderChecklist()

    expect(queryHeading()).not.toBeInTheDocument()
  })
})

describe('OnboardingChecklist steps', () => {
  it('links each step to its page', async () => {
    mockSession(sessionFor('ADMIN'))
    renderChecklist()
    await findHeading()

    expect(screen.getByRole('link', { name: 'Kunden öffnen' })).toHaveAttribute('href', '/customers')
    expect(screen.getByRole('link', { name: 'Fahrzeuge öffnen' })).toHaveAttribute('href', '/vehicles')
    expect(screen.getByRole('link', { name: 'Lager öffnen' })).toHaveAttribute('href', '/inventory')
    expect(screen.getByRole('link', { name: 'Werkstattaufträge öffnen' })).toHaveAttribute('href', '/workshop/orders')
    expect(screen.queryByText('Vier Schritte bis zum ersten Auftrag am Board.')).not.toBeInTheDocument()
    expect(
      screen.queryByText('Erfassen Sie Privat- und Firmenkunden, die Sie abrechnen und betreuen.'),
    ).not.toBeInTheDocument()
  })
})

describe('OnboardingChecklist dismissal', () => {
  it('stays hidden after dismissing and reloading', async () => {
    mockSession(sessionFor('ADMIN'))
    const firstVisit = renderChecklist()
    await findHeading()

    fireEvent.click(screen.getByRole('button', { name: DISMISS_BUTTON }))
    expect(queryHeading()).not.toBeInTheDocument()
    firstVisit.unmount()

    renderChecklist()
    await screen.findByRole('main')
    expect(queryHeading()).not.toBeInTheDocument()
  })

  it('persists the dismissal keyed by the user id', async () => {
    mockSession(sessionFor('ADMIN', 'user-1'))
    renderChecklist()
    await findHeading()

    fireEvent.click(screen.getByRole('button', { name: DISMISS_BUTTON }))

    expect(window.localStorage.getItem(`${STORAGE_KEY_PREFIX}user-1`)).toBe('true')
  })

  it('still shows the checklist to another user on the same browser', async () => {
    mockSession(sessionFor('ADMIN', 'user-1'))
    const firstUser = renderChecklist()
    await findHeading()
    fireEvent.click(screen.getByRole('button', { name: DISMISS_BUTTON }))
    firstUser.unmount()

    mockSession(sessionFor('ADMIN', 'user-2'))
    renderChecklist()

    expect(await findHeading()).toBeInTheDocument()
  })

  it('still hides the checklist for the current visit when browser storage is unavailable', async () => {
    vi.mocked(window.localStorage.setItem).mockImplementationOnce(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    mockSession(sessionFor('ADMIN'))
    renderChecklist()
    await findHeading()

    fireEvent.click(screen.getByRole('button', { name: DISMISS_BUTTON }))

    expect(queryHeading()).not.toBeInTheDocument()
  })
})

describe('OnboardingChecklist progress', () => {
  it('shows 0 of 4 and every step open for an empty tenant', async () => {
    mockSession(sessionFor('ADMIN'))
    renderChecklist()

    await findHeading()
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('0 von 4 erledigt')
    expect(screen.getAllByRole('link')).toHaveLength(4)
    expect(screen.queryByText('Erledigt')).not.toBeInTheDocument()
  })

  it('checks off finished steps and drops their link', async () => {
    mockStepLists(['/api/customers', '/api/vehicles', '/api/inventory'])
    mockSession(sessionFor('ADMIN'))
    renderChecklist()

    await findHeading()
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('3 von 4 erledigt')
    expect(screen.getAllByText('Erledigt')).toHaveLength(3)
    expect(screen.queryByRole('link', { name: 'Kunden öffnen' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Werkstattaufträge öffnen' })).toHaveAttribute('href', '/workshop/orders')
  })

  it('hides the card once all four steps are done', async () => {
    mockStepLists(['/api/customers', '/api/vehicles', '/api/inventory', '/api/workshop/orders'])
    mockSession(sessionFor('ADMIN'))
    renderChecklist()

    await vi.waitFor(() => expect(fetchWithAuth).toHaveBeenCalledTimes(4))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(queryHeading()).not.toBeInTheDocument()
  })

  it('keeps the card and counts a step as open when its check fails', async () => {
    mockStepLists(['/api/customers', '/api/vehicles', '/api/inventory', '/api/workshop/orders'], ['/api/inventory'])
    mockSession(sessionFor('ADMIN'))
    renderChecklist()

    await findHeading()
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('3 von 4 erledigt')
    expect(screen.getByRole('link', { name: 'Lager öffnen' })).toBeInTheDocument()
  })

  it('does not query the lists for roles without access', async () => {
    mockSession(sessionFor('TECH'))
    renderChecklist()

    await screen.findByRole('main')
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})

describe('OnboardingChecklist accessibility', () => {
  it('has no accessibility violations', async () => {
    mockSession(sessionFor('ADMIN'))
    const { container } = renderChecklist()
    await findHeading()

    const { violations } = await axe.run(container)

    expect(violations).toEqual([])
  })
})
