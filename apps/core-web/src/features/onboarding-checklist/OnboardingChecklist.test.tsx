import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import axe from 'axe-core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { useAuthSession, type AuthSession } from '@/api/auth-session'
import { fetchWithAuth } from '@/api/client'
import { SETUP_STEP_IDS } from './onboarding-checklist-config'
import { OnboardingChecklist } from './OnboardingChecklist'
import { setupStatus } from './setup-status.test-fixture'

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

function mockStatus(status = setupStatus(), httpStatus = 200) {
  vi.mocked(fetchWithAuth).mockImplementation(async () => new Response(JSON.stringify(status), { status: httpStatus }))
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
  mockStatus()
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
  it('links every open step of the shared list to the place that finishes it', async () => {
    mockSession(sessionFor('ADMIN'))
    mockStatus(
      setupStatus([], {
        incompleteLegalEntityIds: ['le-1'],
        unmappedLegalEntityIds: ['le-2'],
        unmappedTaxRates: ['13.00', '10.00'],
      }),
    )
    renderChecklist()
    await findHeading()

    const links = await screen.findAllByRole('link')
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Firma vervollständigen', '/settings/legal-entities?entity=le-1'],
      ['Standort anlegen', '/settings/sites'],
      ['Team zuordnen', '/settings/sites'],
      ['Arbeitsplätze anlegen', '/settings/bays'],
      ['Konten zuordnen', '/settings/finance?subtab=accounting-export&legalEntityId=le-2'],
      ['Auftrag anlegen', '/workshop/orders'],
      ['Rechnung erstellen', '/sales/invoices/new'],
    ])
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('0 von 7 erledigt')
    expect(screen.getByText('Ohne Konto: 13 %, 10 %')).toBeInTheDocument()
  })

  it('checks off done steps without a link', async () => {
    mockSession(sessionFor('ADMIN'))
    mockStatus(setupStatus(['company', 'site', 'team']))
    renderChecklist()

    expect(await screen.findByTestId('onboarding-progress')).toHaveTextContent('3 von 7 erledigt')
    expect(screen.queryByRole('link', { name: 'Standort anlegen' })).not.toBeInTheDocument()
    expect(screen.getAllByText('Erledigt')).toHaveLength(3)
  })

  it('renders nothing once every step is done', async () => {
    mockSession(sessionFor('ADMIN'))
    mockStatus(setupStatus(SETUP_STEP_IDS))
    renderChecklist()

    await vi.waitFor(() => expect(fetchWithAuth).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(queryHeading()).not.toBeInTheDocument()
  })

  it('says that the status did not load and reads it again on retry', async () => {
    mockSession(sessionFor('ADMIN'))
    mockStatus(setupStatus(), 500)
    renderChecklist()

    expect(await screen.findByRole('alert')).toHaveTextContent('Einrichtungsstand nicht geladen.')
    expect(screen.queryByTestId('onboarding-progress')).not.toBeInTheDocument()

    mockStatus(setupStatus(['site']))
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))

    expect(await screen.findByTestId('onboarding-progress')).toHaveTextContent('1 von 7 erledigt')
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
  it('does not read the status for roles without access', async () => {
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
