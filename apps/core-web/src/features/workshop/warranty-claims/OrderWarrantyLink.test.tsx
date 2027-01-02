import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { deWorkshop } from '@/test/de-workshop'
import { claimFixture, jsonResponse } from './claim-fixtures.testUtils'
import { OrderWarrantyLink } from './OrderWarrantyLink'

const role = vi.hoisted(() => ({ value: 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.value as 'SALES' | 'TECH') }))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const fetchMock = vi.mocked(fetchWithAuth)

function renderLink() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <OrderWarrantyLink orderId="order-1" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  role.value = 'SALES'
  fetchMock.mockReset()
})
afterEach(cleanup)

describe('OrderWarrantyLink (AUT-4231)', () => {
  it('shows where the claim stands and that it is overdue', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: [claimFixture({ status: 'SUBMITTED_EXTERNALLY', followUpDate: '2000-01-01' })],
        meta: { total: 1 },
      }),
    )
    renderLink()

    expect(await screen.findByText(deWorkshop.warranty.statusFilter.SUBMITTED_EXTERNALLY)).toBeInTheDocument()
    expect(screen.getByText(deWorkshop.warrantyOverview.overdue)).toBeInTheDocument()
    expect(screen.getByRole('link')).toHaveAttribute('href', '/workshop/orders/order-1/garantie-kulanz')
  })

  it('is the plain link for an order without a claim', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [], meta: { total: 0 } }))
    renderLink()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.getByRole('link')).toHaveTextContent(new RegExp(`^${deWorkshop.orderPage.warranty}$`))
  })

  it('asks for nothing when the role may not read claims', () => {
    role.value = 'TECH'
    renderLink()

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
