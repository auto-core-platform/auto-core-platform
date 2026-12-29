// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { handlePickFailure, type PickFailureContext } from './pick-failure'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const lines = [
  { workshopTaskLineItemId: 'line-1', taskId: 't', taskTitle: 'T', itemNo: 'OIL-1', description: 'Oil', requiredQuantity: 2 },
]
const apiError = (status: number, body: Record<string, unknown>) => ({ response: { status, data: body } })

function setup(error: unknown, candidates: typeof lines = lines) {
  const context = {
    error,
    orderId: 'order-1',
    lines: candidates,
    texts: { conflict: 'conflict', notFound: 'notFound', failed: 'failed', noAnswer: 'noAnswer' },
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

  it('marks the row and offers the open quantity when more than open was entered', () => {
    const context = setup(
      apiError(422, { code: 'WORKSHOP_PICK_QUANTITY_EXCEEDS_LINE', lineId: 'line-1', itemNo: 'OIL-1', requested: '5', open: '2' }),
    )
    expect(context.onLineError).toHaveBeenCalledWith(expect.objectContaining({ lineId: 'line-1', available: 2 }))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('names a coded conflict instead of blaming another user', () => {
    setup(apiError(409, { code: 'WORKSHOP_PICK_TOTE_MISMATCH', message: 'x' }))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('Auftrag nutzt andere Box.')
  })

  it('blames another user only for the real version conflict', () => {
    setup(apiError(409, { code: 'WORKSHOP_PICK_CHANGED_CONCURRENTLY', message: 'x' }))
    expect(toast.error).toHaveBeenCalledWith('conflict')
  })

  it('toasts other failures', () => {
    const context = setup(apiError(422, { code: 'WORKSHOP_PICK_DESTINATION_NOT_TOTE' }))
    expect(context.onLineError).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})

describe('marking the failed line', () => {
  function lineErrorOf(body: Record<string, unknown>, candidates: typeof lines) {
    const context = { ...setup(apiError(422, body), candidates) }
    const [call] = context.onLineError.mock.calls
    return call ? { lineId: call[0].lineId, available: call[0].available } : null
  }

  it('marks the line and offers the reserved quantity', () => {
    expect(
      lineErrorOf({ code: 'WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED', lineId: 'line-1', itemNo: 'OIL-1', requested: '2', available: '1' }, lines),
    ).toEqual({ lineId: 'line-1', available: 1 })
  })

  it('marks the line of a stock shortage and offers the pickable quantity, not the free stock', () => {
    expect(
      lineErrorOf(
        { code: 'PICK_STOCK_SHORTAGE', lineId: 'line-1', itemNo: 'OIL-1', requested: '2', missing: '1', available: '0', pickable: '1' },
        lines,
      ),
    ).toEqual({ lineId: 'line-1', available: 1 })
  })

  it('finds the line by part number when only the stock is short', () => {
    expect(
      lineErrorOf({ code: 'WORKSHOP_PICK_INSUFFICIENT_STOCK', itemNo: 'OIL-1', requested: '2', available: '0' }, lines),
    ).toEqual({ lineId: 'line-1', available: null })
  })

  it('offers no quantity when several lines share the short part', () => {
    const twoLines = [...lines, { ...lines[0], workshopTaskLineItemId: 'line-2' }]
    expect(
      lineErrorOf({ code: 'WORKSHOP_PICK_INSUFFICIENT_STOCK', itemNo: 'OIL-1', requested: '2', available: '1' }, twoLines),
    ).toEqual({ lineId: 'line-1', available: null })
  })

  it('ignores other errors and unknown lines', () => {
    expect(lineErrorOf({ code: 'HTTP_422' }, lines)).toBeNull()
    expect(lineErrorOf({ code: 'WORKSHOP_PICK_STAGING_INCOMPLETE', lineId: 'other', itemNo: 'X' }, lines)).toBeNull()
  })

  it('marks the row of a piece article that was sent a fraction', () => {
    const context = setup(
      apiError(422, { statusCode: 422, code: 'WORKSHOP_PICK_QUANTITY_NOT_WHOLE', itemNo: 'OIL-1', unit: 'pcs' }),
    )
    expect(context.onLineError).toHaveBeenCalledWith(expect.objectContaining({ lineId: 'line-1', available: null }))
  })
})

describe('handlePickFailure without an answer (AUT-4083)', () => {
  it('asks to check the booking instead of marking a row or retrying', () => {
    const onLineError = vi.fn()
    const onClose = vi.fn()

    handlePickFailure({
      error: new TypeError('Failed to fetch'),
      orderId: 'order-1',
      lines: [],
      texts: { conflict: 'conflict', notFound: 'notFound', failed: 'failed', noAnswer: 'noAnswer' },
      queryClient: { invalidateQueries: vi.fn() } as unknown as PickFailureContext['queryClient'],
      onClose,
      onLineError,
    })

    expect(toast.error).toHaveBeenCalledWith('noAnswer')
    expect(onClose).not.toHaveBeenCalled()
    expect(onLineError).not.toHaveBeenCalled()
  })
})
