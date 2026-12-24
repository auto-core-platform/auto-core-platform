import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AgentSupervisionDashboardWidget } from './AgentSupervisionDashboardWidget'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  fetchJsonWithAuth: vi.fn(),
  access: null as Access | null,
  activeSiteId: 'site-1' as string | null,
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access ?? accessForRole(null) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: mocks.activeSiteId } }) }))
vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: mocks.fetchJsonWithAuth,
}))
vi.mock('@/lib/runtime-flags', () => ({ isAgentSupervisionEnabled: () => true }))

function renderCard() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AgentSupervisionDashboardWidget />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mocks.access = accessForRole('SALES')
  mocks.activeSiteId = 'site-1'
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('AgentSupervisionDashboardWidget (AUT-2803)', () => {
  it('WHEN entries are open THEN the card shows count, expiring today and the link', async () => {
    mocks.fetchJsonWithAuth.mockResolvedValue({ count: 12, expires_today_count: 2 })
    renderCard()
    expect(await screen.findByText('12 Einträge warten auf Entscheidung')).toBeInTheDocument()
    expect(screen.getByText('2 laufen heute ab')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Agentenüberwachung' })).toHaveAttribute('href', '/agent/supervision')
  })

  it('WHEN nothing is open THEN the card says so', async () => {
    mocks.fetchJsonWithAuth.mockResolvedValue({ count: 0, expires_today_count: 0 })
    renderCard()
    expect(await screen.findByText('Keine offenen Einträge')).toBeInTheDocument()
    expect(screen.queryByText(/heute ab/)).not.toBeInTheDocument()
  })

  it('WHEN the count cannot be loaded THEN an error with retry is shown', async () => {
    mocks.fetchJsonWithAuth.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ count: 1, expires_today_count: 0 })
    renderCard()
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByText('1 Eintrag wartet auf Entscheidung')).toBeInTheDocument()
  })

  it.each(['TECH', 'ACCOUNTING'] as const)('WHEN %s opens the dashboard THEN there is no card and no request', async (role) => {
    mocks.access = accessForRole(role)
    const { container } = renderCard()
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
    expect(container).toBeEmptyDOMElement()
    expect(mocks.fetchJsonWithAuth).not.toHaveBeenCalled()
  })

  it('WHEN the session has no active site THEN there is no card and no request', async () => {
    mocks.activeSiteId = null
    const { container } = renderCard()
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
    expect(container).toBeEmptyDOMElement()
    expect(mocks.fetchJsonWithAuth).not.toHaveBeenCalled()
  })
})
