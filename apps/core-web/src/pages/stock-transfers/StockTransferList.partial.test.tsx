import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { registerGermanUiForTests } from '@/test/german-ui'
import deInventory from '../../../../../locales/de/inventory.json'
import StockTransferList from './StockTransferList'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { userId: 'user-1', activeRole: 'ADMIN', activeSiteId: null } }),
}))

const transferBase = {
  fromSiteId: 'site-w',
  fromSiteName: 'Wien',
  toSiteId: 'site-g',
  toSiteName: 'Graz',
  version: 2,
  requestedByUserId: 'user-1',
  createdAt: '2026-11-08T00:00:00.000Z',
  updatedAt: '2026-11-08T00:00:00.000Z',
}
const line = (approvedQty: string) => ({ id: 'line-1', requestedQty: '3.000', approvedQty })

function renderList(transfers: unknown[]) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const body = String(url).startsWith('/api/stock-transfers') ? transfers : []
    return { ok: true, status: 200, json: async () => body } as Response
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
        <MemoryRouter>
          <StockTransferList />
        </MemoryRouter>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

describe('StockTransferList partial approval marker (AUT-1672)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('flags an approved transfer whose approved quantity is below the request', async () => {
    renderList([
      { ...transferBase, id: 't-1', transferNumber: 'TR-PARTIAL', status: 'APPROVED', lines: [line('2.000')] },
      { ...transferBase, id: 't-2', transferNumber: 'TR-FULL', status: 'APPROVED', lines: [line('3.000')] },
      { ...transferBase, id: 't-3', transferNumber: 'TR-OPEN', status: 'REQUESTED', lines: [line('0.000')] },
    ])

    await screen.findByText('TR-PARTIAL')
    expect(screen.getAllByText(deInventory.stockTransfers.list.partialApproval)).toHaveLength(1)
    const partialRow = screen.getByText('TR-PARTIAL').closest('tr')
    expect(partialRow).toHaveTextContent(deInventory.stockTransfers.list.partialApproval)
  })
})
