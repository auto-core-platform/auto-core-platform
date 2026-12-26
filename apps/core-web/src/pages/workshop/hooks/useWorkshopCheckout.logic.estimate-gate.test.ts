import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import { executeCreateDraftInvoice, executeIssueInvoiceWithDiscounts } from './useWorkshopCheckout.logic'
import { requestExtraWork } from '@/features/workshop/extra-work'
import { RecallBillingCancelled } from '@/features/workshop/recall-billing'
import type { Invoice } from '@/api/types'

vi.mock('@/features/workshop/extra-work', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workshop/extra-work')>()),
  requestExtraWork: vi.fn(),
}))

const refusal = {
  response: {
    status: 409,
    data: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED', estimateNumber: 'KV-2026-0004', estimateStatus: 'DRAFT' },
  },
}

describe('executeCreateDraftInvoice estimate gate (AUT-2023)', () => {
  it('hands an unapproved-estimate refusal to the gate and creates nothing', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(refusal)
    const onNotApproved = vi.fn()

    const id = await executeCreateDraftInvoice('order-1', { mutateAsync }, { onNotApproved })

    expect(id).toBeNull()
    expect(mutateAsync).toHaveBeenCalledWith('order-1')
    expect(onNotApproved).toHaveBeenCalledWith('KV-2026-0004')
  })

  it('repeats the draft with the reason once the advisor proceeds', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ id: 'inv-1', invoice_number: 'RE-D-12' } as Invoice)

    const id = await executeCreateDraftInvoice(
      'order-1',
      { mutateAsync },
      { reason: 'Kunde mündlich einverstanden', onNotApproved: vi.fn() },
    )

    expect(id).toBe('inv-1')
    expect(mutateAsync).toHaveBeenCalledWith({
      orderId: 'order-1',
      estimateOverrideReason: 'Kunde mündlich einverstanden',
    })
  })

  it('asks how to settle unconfirmed extra work and repeats the draft afterwards (AUT-3871)', async () => {
    const mutateAsync = vi.fn().mockRejectedValue({
      response: {
        status: 409,
        data: { code: 'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED', approvedGross: '323.88', currentGross: '611.88' },
      },
    })
    const retry = vi.fn()

    const id = await executeCreateDraftInvoice('order-1', { mutateAsync }, { onNotApproved: vi.fn(), retry })

    expect(id).toBeNull()
    const [request] = vi.mocked(requestExtraWork).mock.calls[0]
    expect(request.conflict.currentGross).toBe('611.88')
    request.resume()
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

describe('executeCreateDraftInvoice recall question (AUT-4590)', () => {
  it('creates nothing and shows no error once the user cancels', async () => {
    const error = vi.spyOn(toast, 'error')
    const mutateAsync = vi.fn().mockRejectedValue(new RecallBillingCancelled())

    await expect(executeCreateDraftInvoice('order-1', { mutateAsync })).resolves.toBeNull()

    expect(error).not.toHaveBeenCalled()
  })
})

describe('executeIssueInvoiceWithDiscounts extra work (AUT-3871)', () => {
  it('asks about the extra work instead of showing an error toast', async () => {
    const onExtraWork = vi.fn()

    const issued = await executeIssueInvoiceWithDiscounts({
      activeInvoiceId: 'inv-1',
      fetchedInvoice: null,
      lineDiscountOverrides: {},
      checkoutLineRowByRowKey: new Map(),
      updateInvoiceDiscount: { mutateAsync: vi.fn() },
      issueInvoice: {
        mutateAsync: vi.fn().mockRejectedValue({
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
        }),
      },
      onExtraWork,
    })

    expect(issued).toBe(false)
    expect(onExtraWork).toHaveBeenCalledWith(expect.objectContaining({ currentGross: '611.88' }))
  })
})
