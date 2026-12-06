import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useEstimateApprovalGate } from './useEstimateApprovalGate'

const fetchEstimate = vi.hoisted(() => vi.fn())
vi.mock('@/api/workshop-estimates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workshop-estimates')>()),
  fetchWorkshopOrderEstimate: fetchEstimate,
}))

const version = (status: string) => ({ id: `v-${status}`, version: 1, status })
const estimateWith = (...statuses: string[]) => ({
  estimate_number: 'KV-2026-0004',
  versions: statuses.map(version),
})

function setup() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  )
  return renderHook(() => useEstimateApprovalGate(), { wrapper })
}

describe('useEstimateApprovalGate', () => {
  beforeEach(() => fetchEstimate.mockReset())

  it('asks before sending for a draft estimate and offers no recordable version', async () => {
    fetchEstimate.mockResolvedValue(estimateWith('DRAFT'))
    const { result } = setup()
    const resume = vi.fn()

    let shown = false
    await act(async () => {
      shown = await result.current.intercept('order-1', resume)
    })

    expect(shown).toBe(true)
    expect(result.current.prompt).toMatchObject({
      orderId: 'order-1',
      estimateNumber: 'KV-2026-0004',
      status: 'DRAFT',
      recordableVersion: null,
    })
    expect(resume).not.toHaveBeenCalled()
  })

  it('lets a sent estimate be recorded, then repeats the step without a reason', async () => {
    fetchEstimate.mockResolvedValue(estimateWith('SENT'))
    const { result } = setup()
    const resume = vi.fn().mockResolvedValue(undefined)

    await act(async () => {
      await result.current.intercept('order-1', resume)
    })
    expect(result.current.prompt?.recordableVersion?.id).toBe('v-SENT')
    await act(async () => {
      await result.current.recorded()
    })

    expect(resume).toHaveBeenCalledWith()
    expect(result.current.prompt).toBeNull()
  })

  it.each([
    ['an approved version', estimateWith('SENT', 'APPROVED')],
    ['no estimate', null],
  ])('does not ask for %s', async (_label, estimate) => {
    fetchEstimate.mockResolvedValue(estimate)
    const { result } = setup()

    let shown = true
    await act(async () => {
      shown = await result.current.intercept('order-1', vi.fn())
    })

    expect(shown).toBe(false)
    expect(result.current.prompt).toBeNull()
  })

  it('repeats with the reason and does not ask again for that order', async () => {
    fetchEstimate.mockResolvedValue(estimateWith('DRAFT'))
    const { result } = setup()
    const resume = vi.fn().mockResolvedValue(undefined)

    await act(async () => {
      await result.current.intercept('order-1', resume)
    })
    await act(async () => {
      await result.current.proceed('Kunde mündlich einverstanden')
    })
    expect(resume).toHaveBeenCalledWith('Kunde mündlich einverstanden')

    let shownAgain = true
    await act(async () => {
      shownAgain = await result.current.intercept('order-1', resume)
    })
    expect(shownAgain).toBe(false)
  })

  it('shows the question for a server refusal with the number of the refusal when the estimate is not available', async () => {
    fetchEstimate.mockResolvedValue(null)
    const { result } = setup()

    await act(async () => {
      await result.current.request({ orderId: 'order-1', estimateNumber: 'KV-2026-0004', resume: vi.fn() })
    })

    expect(result.current.prompt).toMatchObject({ estimateNumber: 'KV-2026-0004', status: null })
  })
})
