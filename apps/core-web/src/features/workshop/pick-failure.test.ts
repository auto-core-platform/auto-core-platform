// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { handlePickFailure, type PickFailureContext } from './pick-failure'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const lines = [
  { workshopTaskLineItemId: 'line-1', taskId: 't', taskTitle: 'T', itemNo: 'OIL-1', description: 'Oil', requiredQuantity: 2 },
]
const apiError = (status: number, body: Record<string, unknown>) => ({ response: { status, data: body } })

function setup(error: unknown) {
  const context = {
    error,
    orderId: 'order-1',
    lines,
    texts: { conflict: 'conflict', notFound: 'notFound', failed: 'failed' },
    queryClient: { invalidateQueries: vi.fn() } as unknown as PickFailureContext['queryClient'],
    onClose: vi.fn(),
    onLineError: vi.fn(),
  }
  handlePickFailure(context)
  return context
}

describe('handlePickFailure', () => {
  beforeEach(() => vi.clearAllMocks())

  it('refetches and shows the generic text on a plain conflict', () => {
    const context = setup(apiError(409, { statusCode: 409, message: 'x' }))
    expect(toast.error).toHaveBeenCalledWith('conflict')
    expect(context.queryClient.invalidateQueries).toHaveBeenCalledTimes(2)
  })

  it('closes the drawer when the order is gone', () => {
    const context = setup(apiError(404, { statusCode: 404 }))
    expect(context.onClose).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('Der Eintrag wurde nicht gefunden.')
  })

  it('marks the row instead of toasting when a line is short', () => {
    const context = setup(
      apiError(422, { code: 'WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED', lineId: 'line-1', itemNo: 'OIL-1', requested: '2', available: '1' }),
    )
    expect(context.onLineError).toHaveBeenCalledWith(expect.objectContaining({ lineId: 'line-1', available: 1 }))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('toasts other failures', () => {
    const context = setup(apiError(422, { code: 'WORKSHOP_PICK_DESTINATION_NOT_TOTE' }))
    expect(context.onLineError).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
