import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { triggerBlobDownload } from '@/lib/download'
import deFinance from '../../../../../locales/de/finance.json'
import RecapitulativeStatementPage from './RecapitulativeStatementPage'
import { previousMonth } from './recapitulative-statement-month'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({ role: 'ADMIN' }) }))
vi.mock('@/lib/receivables-access', () => ({ canReadReceivables: () => true }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  // No digest: the offset read does not compare it with a scope client that this test does not start.
  useScopeContextDigest: () => undefined,
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
  useScopeExplicitRefreshRequired: () => false,
  useScopeHandshakeBlocking: () => false,
}))

const TEXT = deFinance.recapitulativeStatement
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const renderPage = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RecapitulativeStatementPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('RecapitulativeStatementPage (AUT-3330)', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
  })

  it('lists UID, amount and kind of last month and offers them as a file', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      respond({
        rows: [
          {
            sellerVatId: 'ATU12345678',
            customerVatId: 'DE123456789',
            customerName: 'Muster GmbH',
            kind: 'SUPPLY',
            netAmount: '1234.50',
          },
        ],
      }),
    )
    renderPage()

    expect(await screen.findByText('DE123456789')).toBeInTheDocument()
    expect(screen.getByText(`Muster GmbH · ${TEXT.kind.SUPPLY}`)).toBeInTheDocument()
    const month = previousMonth(new Date())
    expect(fetchWithAuth).toHaveBeenCalledWith(
      `/api/finance/recapitulative-statement?fromMonth=${month}&toMonth=${month}`,
    )
    fireEvent.click(screen.getByRole('button', { name: TEXT.export }))
    const [blob, fileName] = vi.mocked(triggerBlobDownload).mock.calls[0]
    expect(fileName).toBe(`zm-${month}-${month}.csv`)
    expect(await blob.text()).toContain('DE123456789')
  })

  it('says when there is nothing to report and reads the chosen month again', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => respond({ rows: [] }))
    renderPage()

    expect(await screen.findByText(TEXT.empty)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: TEXT.export })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(TEXT.from), { target: { value: '2026-01' } })

    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenCalledWith(expect.stringContaining('fromMonth=2026-01')),
    )
  })

  it('shows the error when the list cannot be read', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(respond({ message: 'Kaputt' }, 500))
    renderPage()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('takes the month before the current one, also in January', () => {
    expect(previousMonth(new Date(2027, 0, 15))).toBe('2026-12')
  })
})
