import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { receivablesKeys } from '@/api/receivables'
import { registerGermanUiForTests } from '@/test/german-ui'
import { FinanceCardBody } from './FinanceCardBody'

registerGermanUiForTests()

const fetchPage = vi.hoisted(() => vi.fn())
vi.mock('@/api/cursor-list-fetch', () => ({ fetchCursorListPage: fetchPage }))
vi.mock('@/auth/use-scope-context-digest', () => ({
  useScopeContextDigest: () => 'scope-1',
  useScopeContextReady: () => true,
  useScopeContextQuarantined: () => false,
}))

const page = (invoiceNumber: string) => ({
  data: [{ id: invoiceNumber, invoiceNumber, customerName: 'Kunde', outstanding: '120.00', currency: 'EUR', dueDate: '2026-10-01' }],
  meta: {},
})

afterEach(cleanup)

describe('FinanceCardBody: open invoices', () => {
  it('WHEN the receivables are invalidated, as after a booked payment, THEN the rows reload', async () => {
    fetchPage.mockResolvedValueOnce(page('RE-1')).mockResolvedValue(page('RE-2'))
    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <FinanceCardBody card={{ kind: 'openInvoices', href: '/finance/receivables' }} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('RE-1 · Kunde')).toBeTruthy()
    expect(String(fetchPage.mock.calls[0][0])).toContain('limit=5')

    await client.invalidateQueries({ queryKey: receivablesKeys.all })

    expect(await screen.findByText('RE-2 · Kunde')).toBeTruthy()
    expect(screen.queryByText('RE-1 · Kunde')).toBeNull()
  })
})
