import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import {
  EstimateApprovalContext,
  type EstimateApprovalGate,
} from '@/pages/workshop/hooks/useEstimateApprovalGate'
import { useWorkOrderActionRunContext } from './use-work-order-action-run-context'

const updateTaskMutate = vi.hoisted(() => vi.fn())
vi.mock('@/api/workshop', () => ({
  useAssignBoard: () => ({ mutateAsync: vi.fn() }),
  useGenerateWorkshopPdf: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopOrder: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopTask: () => ({ mutateAsync: updateTaskMutate }),
  useWorkshopResources: () => ({ data: undefined }),
  downloadWorkshopPdf: vi.fn(),
}))
vi.mock('@/api/loaner-vehicles', () => ({ useCancelLoanerBooking: () => ({ mutateAsync: vi.fn() }) }))

const refusal = {
  response: {
    status: 409,
    data: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED', estimateNumber: 'KV-2026-0004', estimateStatus: 'DRAFT' },
  },
}

function setup() {
  const gate = { request: vi.fn().mockResolvedValue(undefined) } as unknown as EstimateApprovalGate
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <EstimateApprovalContext.Provider value={gate}>{children}</EstimateApprovalContext.Provider>
    </MemoryRouter>
  )
  const { result } = renderHook(() => useWorkOrderActionRunContext(), { wrapper })
  return { gate, run: result.current }
}

describe('work order run context (palette and peek sheet) estimate gate', () => {
  it('hands a not-approved refusal to the shared warning instead of an error toast', async () => {
    updateTaskMutate.mockReset().mockRejectedValueOnce(refusal).mockResolvedValueOnce({})
    const { gate, run } = setup()

    await run.updateTaskStatus?.('order-1', 'task-1', 'DONE', 'IN_PROGRESS')

    expect(gate.request).toHaveBeenCalledWith({
      orderId: 'order-1',
      estimateNumber: 'KV-2026-0004',
      resume: expect.any(Function),
    })
    const { resume } = vi.mocked(gate.request).mock.calls[0][0]
    await resume('Kunde telefonisch einverstanden')
    expect(updateTaskMutate).toHaveBeenLastCalledWith({
      orderId: 'order-1',
      taskId: 'task-1',
      status: 'DONE',
      estimateOverrideReason: 'Kunde telefonisch einverstanden',
    })
  })
})
