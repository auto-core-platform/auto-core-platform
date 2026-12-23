import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AccountingExportDraftNotice } from './accounting-export-draft-notice'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
const accessState: { role: FixtureRole } = { role: 'ACCOUNTING' }
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessState.role) }))

const respondWith = (body: unknown) =>
  vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))

function renderNotice(dateFrom: string | null = '2026-12-01') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AccountingExportDraftNotice legalEntityId="le-1" dateFrom={dateFrom} dateTo="2026-12-31" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('AccountingExportDraftNotice (AUT-2894)', () => {
  afterEach(() => {
    cleanup()
    vi.mocked(fetchWithAuth).mockReset()
    accessState.role = 'ACCOUNTING'
  })

  it('names the number of drafts per kind with a link to the draft list', async () => {
    respondWith({ purchaseInvoices: 1, creditNotes: 1 })
    renderNotice()
    expect(await screen.findByText('2 Entwürfe im Zeitraum sind noch nicht gebucht')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Eingangsrechnungen: 1' })).toHaveAttribute(
      'href',
      '/purchase-bills?filter_status=DRAFT',
    )
    expect(screen.getByRole('link', { name: 'Gutschriften: 1' })).toHaveAttribute(
      'href',
      '/finance/credit-notes?filter_status=DRAFT',
    )
    expect(vi.mocked(fetchWithAuth)).toHaveBeenCalledWith(
      '/api/finance/accounting-export-readiness/drafts?legalEntityId=le-1&dateTo=2026-12-31&dateFrom=2026-12-01',
    )
  })

  it('leaves out a kind without drafts and uses the singular', async () => {
    respondWith({ purchaseInvoices: 0, creditNotes: 1 })
    renderNotice(null)
    expect(await screen.findByText('1 Entwurf im Zeitraum ist noch nicht gebucht')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Eingangsrechnungen/ })).not.toBeInTheDocument()
  })

  it.each([
    ['without drafts', () => respondWith({ purchaseInvoices: 0, creditNotes: 0 })],
    ['when the count fails', () => vi.mocked(fetchWithAuth).mockResolvedValue(new Response('{}', { status: 500 }))],
  ])('shows nothing %s', async (_name, arrange) => {
    arrange()
    const { container } = renderNotice()
    await vi.waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(container).toBeEmptyDOMElement()
  })

  it.each<[string, FixtureRole, string]>([
    ['a role without export access', 'TECH', '2026-12-01'],
    ['an unfinished period', 'ACCOUNTING', ''],
    ['a reversed period', 'ACCOUNTING', '2027-01-01'],
  ])('sends no request for %s', (_name, role, dateFrom) => {
    accessState.role = role
    renderNotice(dateFrom)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
