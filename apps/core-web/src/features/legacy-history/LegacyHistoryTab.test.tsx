import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deCommon from '../../../../../locales/de/common.json'
import { LegacyHistoryTab } from './LegacyHistoryTab'

const fetchMock = vi.fn()
vi.mock('@/api/api-error', () => ({
  fetchJsonWithAuth: (...args: unknown[]) => fetchMock(...args),
}))

const doc = {
  id: 'd1',
  doc_type: 'CREDIT_MEMO',
  origin: 'PRIOR_SYSTEM',
  doc_no: 'OLD-C01',
  doc_date: '2019-09-30',
  gross_total: '12.00',
}

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LegacyHistoryTab scope={{ customerId: 'c1' }} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  fetchMock.mockReset()
})

describe('LegacyHistoryTab', () => {
  it('lists documents with the legacy banner and the prior-system badge', async () => {
    fetchMock.mockResolvedValue({ data: [doc], next_cursor: null })
    renderTab()
    expect(await screen.findByText('OLD-C01')).toBeInTheDocument()
    expect(screen.getByText(deCommon.legacyHistory.banner)).toBeInTheDocument()
    expect(screen.getByText(deCommon.legacyHistory.priorSystem)).toBeInTheDocument()
    expect(screen.getByText(/^.€ 12,00/)).toBeInTheDocument()
  })

  it('shows the empty and error states', async () => {
    fetchMock.mockResolvedValueOnce({ data: [], next_cursor: null })
    renderTab()
    expect(await screen.findByText(deCommon.legacyHistory.empty)).toBeInTheDocument()
    cleanup()
    fetchMock.mockRejectedValueOnce(new Error('boom'))
    renderTab()
    expect(await screen.findByRole('alert')).toHaveTextContent(deCommon.legacyHistory.loadError)
  })
})
