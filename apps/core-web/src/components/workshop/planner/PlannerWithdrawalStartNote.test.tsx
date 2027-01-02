import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { PlannerWithdrawalStartNote } from './PlannerWithdrawalStartNote'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const request = vi.mocked(fetchWithAuth)
const HELD = /Beginn erst ab 19\.01\.2027 \(Widerrufsfrist\)/

function renderNote(orderId: string | undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <PlannerWithdrawalStartNote orderId={orderId} />
    </QueryClientProvider>,
  )
  return { ...view, client }
}

const answer = (body: object, status = 200) => request.mockResolvedValue(new Response(JSON.stringify(body), { status }))

describe('PlannerWithdrawalStartNote (AUT-4239)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })
  afterEach(cleanup)

  it('WHEN the order is held THEN it says from when work can start, asked for this order', async () => {
    answer({ earliestStartDate: '2027-01-19', slots: [] })

    renderNote('wo-1')

    expect(await screen.findByText(HELD)).toBeTruthy()
    expect(String(request.mock.calls[0][0])).toContain('orderId=wo-1')
  })

  it('WHEN there is no order THEN nothing is asked', () => {
    const { container } = renderNote(undefined)

    expect(request).not.toHaveBeenCalled()
    expect(container.textContent).toBe('')
  })

  it('WHEN the request fails THEN nothing shows', async () => {
    answer({ message: 'boom' }, 500)

    const { container, client } = renderNote('wo-1')

    await waitFor(() => expect(client.getQueryCache().getAll()[0]?.state.status).toBe('error'))
    expect(container.textContent).toBe('')
  })
})
