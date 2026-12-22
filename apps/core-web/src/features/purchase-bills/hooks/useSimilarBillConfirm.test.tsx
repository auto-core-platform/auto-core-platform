import type { ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { useSimilarBillConfirm } from './useSimilarBillConfirm'

vi.mock('@/api/client')

const similar = { id: 'bill-8', vendorInvoiceNumber: 'RE-2026/001', invoiceDate: '2026-03-02', totalAmount: 120 }
const input = {
  vendorId: 'vendor-1',
  vendorInvoiceNumber: 'RE 2026 001',
  invoiceDate: '2026-03-02',
  documentTotal: '120,00',
  lines: [],
}

const answerWith = (body: object, ok = true) =>
  vi.mocked(fetchWithAuth).mockResolvedValue({ ok, status: ok ? 200 : 500, json: async () => body } as Response)

function renderConfirm() {
  const client = new QueryClient()
  return renderHook(() => useSimilarBillConfirm(input), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
}

describe('useSimilarBillConfirm (AUT-3253)', () => {
  afterEach(() => vi.resetAllMocks())

  it('goes on without asking when nothing is similar', async () => {
    answerWith({ duplicate: null, similar: null })
    const { result } = renderConfirm()

    await expect(result.current.confirm()).resolves.toBe(true)
    expect(vi.mocked(fetchWithAuth).mock.calls[0][0]).toContain('amount=120')
    expect(result.current.match).toBeNull()
  })

  it.each([true, false])('waits for the answer %s on a similar bill', async (createAnyway) => {
    answerWith({ duplicate: null, similar })
    const { result } = renderConfirm()

    let confirmed!: Promise<boolean>
    act(() => {
      confirmed = result.current.confirm()
    })
    await waitFor(() => expect(result.current.match).toEqual(similar))
    act(() => result.current.answer(createAnyway))

    await expect(confirmed).resolves.toBe(createAnyway)
    expect(result.current.match).toBeNull()
  })

  it('does not block creating when the check fails', async () => {
    answerWith({}, false)
    const { result } = renderConfirm()

    await expect(result.current.confirm()).resolves.toBe(true)
  })
})
