import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { VehicleSale } from '@/api/vehicle-stock'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../locales/de/sales.json'
import { VehicleSaleTaxControls } from './VehicleSaleTaxControls'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/components/tax-case/TaxCaseCard', () => ({
  TaxCaseCard: ({ taxFreeBlockedReason }: { taxFreeBlockedReason?: string }) => <p>{taxFreeBlockedReason ?? 'free'}</p>,
}))
vi.mock('@/features/actions/use-action-access', () => {
  const access = accessForRole('ADMIN')
  return { useActionAccess: () => access }
})

afterEach(cleanup)

const sale = {
  id: 'sale-1',
  status: 'DRAFT',
  customer_id: 'c-1',
  customer: { type: 'COMPANY' },
  tax_case: 'DOMESTIC',
} as unknown as VehicleSale

describe('vehicle sale tax case with a down payment (AUT-4790)', () => {
  it.each([
    ['OPEN', de.taxCase.openDownPayment],
    ['PAID', de.taxCase.openDownPayment],
    ['CANCELLED', 'free'],
  ])('down payment %s: %s', async (status, shown) => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => new Response(JSON.stringify({ items: [{ status }] })))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <VehicleSaleTaxControls sale={sale} locked={false} block={null} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/down-payments?vehicleSaleId=sale-1')
    expect(screen.getByText(shown)).toBeInTheDocument()
  })
})
