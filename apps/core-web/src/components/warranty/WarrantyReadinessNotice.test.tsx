import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { deWorkshop } from '@/test/de-workshop'
import { WarrantyReadinessNotice } from './WarrantyReadinessNotice'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
const role = vi.hoisted(() => ({ current: 'SALES' as 'SALES' | 'TECH' }))
vi.mock('@/features/actions/use-action-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useActionAccess: () => accessForRole(role.current) }
})

function renderNotice(data: unknown[]) {
  vi.mocked(fetchWithAuth).mockReset()
  vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ data })))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WarrantyReadinessNotice orderId="order-1" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('warranty readiness before the handover (AUT-4583)', () => {
  it('names what is missing and links to the claim', async () => {
    role.current = 'SALES'
    renderNotice([{ claimId: 'claim-1', missing: ['faultCode', 'photo'] }])

    expect(await screen.findByRole('alert')).toHaveTextContent(
      `Für den Garantieantrag fehlt: ${deWorkshop.warranty.field.faultCode}, ${deWorkshop.warranty.field.photo}`,
    )
    expect(screen.getByRole('link')).toHaveAttribute('href', '/workshop/orders/order-1/garantie-kulanz?claim=claim-1')
  })

  it('shows nothing when nothing is missing', async () => {
    role.current = 'SALES'
    const { container } = renderNotice([])

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('does not ask the API for a role without claims', () => {
    role.current = 'TECH'
    renderNotice([])

    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
