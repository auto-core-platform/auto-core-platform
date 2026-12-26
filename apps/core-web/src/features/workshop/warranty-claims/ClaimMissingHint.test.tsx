import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ClaimMissingHint } from './ClaimMissingHint'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/features/actions/action-role-predicates', () => ({ canOpenBackOfficeDetail: () => true }))

registerGermanUiForTests()

const order = (bearer: 'CUSTOMER' | 'WARRANTY') =>
  ({ id: 'wo-1', tasks: [{ cost_bearer: bearer, lineItems: [{ id: 'l1' }] }] }) as unknown as WorkshopOrder

function show(value: WorkshopOrder, count: number) {
  vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify({ warranty_lines_without_claim: count })))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <ClaimMissingHint order={value} />
    </QueryClientProvider>,
  )
  return { ...view, client }
}

describe('ClaimMissingHint (AUT-4656)', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())
  afterEach(cleanup)

  it.each([
    [1, '1 Garantieposition ohne Garantiefall'],
    [2, '2 Garantiepositionen ohne Garantiefall'],
  ])('says that %i warranty line(s) have no claim', async (count, text) => {
    show(order('WARRANTY'), count)
    expect(await screen.findByTestId('claim-missing-hint')).toHaveTextContent(text)
  })

  it('shows nothing once every warranty line has a claim', async () => {
    const { container, client } = show(order('WARRANTY'), 0)
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(container).toBeEmptyDOMElement()
  })

  it('asks nothing for an order without warranty lines', () => {
    const { container } = show(order('CUSTOMER'), 3)
    expect(container).toBeEmptyDOMElement()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
