import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { requestExtraWork, type ExtraWorkRequest } from '@/features/workshop/extra-work'
import { RecallBillingCancelled } from '@/features/workshop/recall-billing'
import { useCheckoutInvoiceLink } from './useDraftInvoiceMaintenance'

const regenerate = vi.fn()

vi.mock('@/api/invoices', () => ({
  useRegenerateDraftInvoice: () => ({ mutateAsync: regenerate, isPending: false }),
  useDiscardDraftInvoice: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/workshop/extra-work', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workshop/extra-work')>()),
  requestExtraWork: vi.fn(),
}))

const refusal = {
  response: {
    status: 409,
    data: {
      code: 'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED',
      estimateNumber: 'KV-2026-0004',
      approvedGross: '323.88',
      currentGross: '611.88',
      declined: 'false',
    },
  },
}

describe('regenerating a draft with extra work (AUT-3871)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('asks first and rebuilds the draft once the answer is saved', async () => {
    regenerate.mockRejectedValueOnce(refusal).mockResolvedValue({})
    const { result } = renderHook(() => useCheckoutInvoiceLink({ id: 'order-1', invoice: { id: 'inv-1' } }))

    await act(() => result.current.handleRegenerateDraft())

    expect(toast.error).not.toHaveBeenCalled()
    const request = vi.mocked(requestExtraWork).mock.calls[0][0] as ExtraWorkRequest
    expect(request).toMatchObject({ orderId: 'order-1', conflict: { currentGross: '611.88' } })

    await act(async () => request.resume())

    expect(regenerate).toHaveBeenCalledTimes(2)
    expect(toast.success).toHaveBeenCalledWith('checkout.toast.draftRegenerated')
  })
})

describe('regenerating a draft the estimate gate refuses (AUT-3894)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('says to discard the draft and create it again with a reason', async () => {
    regenerate.mockRejectedValueOnce({
      response: { status: 409, data: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED', estimateNumber: 'KV-2026-0004' } },
    })
    const { result } = renderHook(() => useCheckoutInvoiceLink({ id: 'order-1', invoice: { id: 'inv-1' } }))

    await act(() => result.current.handleRegenerateDraft())

    expect(toast.error).toHaveBeenCalledWith(expect.any(String), {
      description: 'Entwurf verwerfen und neu anlegen, um mit Begründung fortzufahren.',
    })
  })
})

describe('regenerating a draft the user does not bill to the customer (AUT-4590)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows neither an error nor a success', async () => {
    regenerate.mockRejectedValueOnce(new RecallBillingCancelled())
    const { result } = renderHook(() => useCheckoutInvoiceLink({ id: 'order-1', invoice: { id: 'inv-1' } }))

    await act(() => result.current.handleRegenerateDraft())

    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})
