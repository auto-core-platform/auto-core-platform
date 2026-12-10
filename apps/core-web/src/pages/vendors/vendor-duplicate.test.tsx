import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import deFinance from '../../../../../locales/de/finance.json'
import { VendorDuplicateHint } from './vendor-duplicate'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const renderHint = (candidates: unknown[]) => {
  vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, status: 200, json: async () => candidates } as Response)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <VendorDuplicateHint name="Händler ums Eck" email="" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('VendorDuplicateHint (AUT-1832)', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())

  it('names the creditor number when the existing vendor has one', async () => {
    renderHint([{ id: 'v-1', name: 'Händler ums Eck', accountNumber: 'K-77', matchedOn: ['name'] }])
    const hint = await screen.findByTestId('vendor-duplicate-hint')
    expect(hint).toHaveTextContent('Kreditorennummer K-77')
  })

  it('shows no empty number when the existing vendor has no creditor number', async () => {
    renderHint([{ id: 'v-1', name: 'Händler ums Eck', accountNumber: null, matchedOn: ['name'] }])
    const hint = await screen.findByTestId('vendor-duplicate-hint')
    expect(hint).toHaveTextContent(deFinance.vendors.dialog.duplicateHintNoAccount.replace('{{name}}', 'Händler ums Eck'))
    expect(hint).not.toHaveTextContent('Kreditorennummer')
  })
})
