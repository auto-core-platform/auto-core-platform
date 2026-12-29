import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { useWorkOrderActionRunContext } from './use-work-order-action-run-context'

const updateTaskMutate = vi.hoisted(() => vi.fn())
const gate = vi.hoisted(() => ({ request: vi.fn(), intercept: vi.fn() }))
vi.mock('@/features/workshop/estimate-approval-gate', () => ({ estimateApprovalGate: gate }))
vi.mock('@/api/workshop', () => ({
  useAssignBoard: () => ({ mutateAsync: vi.fn() }),
  useGenerateWorkshopPdf: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopOrder: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopTask: () => ({ mutateAsync: updateTaskMutate }),
  useWorkshopResources: () => ({ data: undefined }),
  downloadWorkshopPdf: vi.fn(),
}))
vi.mock('@/features/workshop/finish-order-gate', () => ({ confirmFinishForTaskStatus: vi.fn().mockResolvedValue({}) }))
vi.mock('@/api/loaner-vehicles', () => ({ useCancelLoanerBooking: () => ({ mutateAsync: vi.fn() }), useNoShowLoanerBooking: () => ({ mutateAsync: vi.fn() }), useRepairLoanerDamages: () => ({ mutateAsync: vi.fn() }) }))

const refusal = {
  response: {
    status: 409,
    data: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED', estimateNumber: 'KV-2026-0004', estimateStatus: 'DRAFT' },
  },
}

function setup() {
  gate.request.mockReset().mockResolvedValue(undefined)
  const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>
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
    const { resume } = gate.request.mock.calls[0][0] as { resume: (reason: string) => Promise<void> }
    await resume('Kunde telefonisch einverstanden')
    expect(updateTaskMutate).toHaveBeenLastCalledWith({
      orderId: 'order-1',
      taskId: 'task-1',
      status: 'DONE',
      estimateOverrideReason: 'Kunde telefonisch einverstanden',
    })
  })
})
