import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardOrder } from '@/api/workshop'
import { useWorkshopBoardAssignment } from './useWorkshopBoardAssignment'

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: mocks.success, warning: mocks.warning, error: mocks.error } }))
vi.mock('@/api/workshop', () => ({ useAssignBoard: () => ({ mutateAsync: mocks.mutateAsync }) }))

const order = {
  id: 'o1',
  orderNumber: 'WO-1',
  mechanicId: 'mech-a',
  bayId: 'bay-a',
  tasks: [],
} as unknown as BoardOrder
const startedOrder = {
  ...order,
  tasks: [{ id: 't1', title: 'Bremsen', status: 'IN_PROGRESS', mechanicId: null }],
} as unknown as BoardOrder

const mechanicNameById = new Map([
  ['mech-a', 'Anna A'],
  ['mech-b', 'Ben B'],
])
const toMechanicB = { kind: 'mechanic' as const, id: 'mech-b', label: 'Ben B' }

function setup(viewMode: 'mechanic' | 'bay', orders: BoardOrder[] = [order]) {
  return renderHook(() => useWorkshopBoardAssignment(viewMode, { orders, mechanicNameById }))
}

function lastToast() {
  const [message, options] = mocks.success.mock.calls.at(-1) as [string, { action?: { label: string; onClick: () => void } }?]
  return { message, action: options?.action }
}

describe('useWorkshopBoardAssignment undo (AUT-1875)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.mutateAsync.mockResolvedValue({})
  })

  it('mechanic A -> mechanic B: toast names order and target, undo PATCHes mechanic A', async () => {
    const { result } = setup('mechanic')
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(lastToast().message).toBe('WO-1 → Ben B')
    expect(lastToast().action?.label).toBe('Rückgängig')

    act(() => lastToast().action?.onClick())
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(2))
    expect(mocks.mutateAsync).toHaveBeenLastCalledWith({ orderId: 'o1', mechanicId: 'mech-a', expectedMechanicId: 'mech-b' })
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(2))
    expect(lastToast().message).toBe('Mechaniker zugewiesen')
    expect(lastToast().message).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
    expect(lastToast().action).toBeUndefined()
  })

  it('unresolved target name: plain success toast, no id and no empty arrow', async () => {
    const uuid = 'a071ec16-7aa7-4399-9a2c-77de9789ebff'
    const { result } = setup('mechanic')
    act(() => result.current.assign('o1', { kind: 'mechanic', id: uuid, label: '' }))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(lastToast().message).toBe('Mechaniker zugewiesen')
    expect(lastToast().message).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
    expect(lastToast().message).not.toContain('→')
    expect(lastToast().action?.label).toBe('Rückgängig')
  })

  it('bay move: undo PATCHes the previous bay', async () => {
    const { result } = setup('bay')
    act(() => result.current.assign('o1', { kind: 'bay', id: 'bay-b', label: 'Bay B' }))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(lastToast().message).toBe('WO-1 → Bay B')

    act(() => lastToast().action?.onClick())
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(2))
    expect(mocks.mutateAsync).toHaveBeenLastCalledWith({ orderId: 'o1', bayId: 'bay-a', expectedBayId: 'bay-b' })
  })

  it.each([
    ['bay', 'mechanic', 'Arbeitsplatzzuweisung entfernt', { orderId: 'o1', bayId: null, expectedBayId: 'bay-a' }],
    ['mechanic', 'bay', 'Mechanikerzuweisung entfernt', { orderId: 'o1', mechanicId: null, expectedMechanicId: 'mech-a' }],
  ] as const)('removing the %s in the %s view keeps the removal text instead of a wrong target', async (clearKind, view, text, payload) => {
    const { result } = setup(view)
    act(() => result.current.assign('o1', null, clearKind))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(mocks.mutateAsync).toHaveBeenCalledWith(payload)
    expect(lastToast().message).toBe(text)
    expect(lastToast().action?.label).toBe('Rückgängig')
  })

  it('a confirmed handover shows the plain success toast without Rückgängig', async () => {
    const { result } = setup('mechanic', [startedOrder])
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(result.current.handoverRequest).not.toBeNull())
    expect(mocks.mutateAsync).not.toHaveBeenCalled()

    act(() => result.current.confirmHandover('ALL'))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(mocks.mutateAsync).toHaveBeenCalledWith({ orderId: 'o1', mechanicId: 'mech-b', expectedMechanicId: 'mech-a', handover: 'ALL' })
    expect(mocks.success).toHaveBeenCalledWith('Mechaniker zugewiesen')
    expect(mocks.success.mock.calls[0]).toHaveLength(1)
  })
})

describe('stale assignment (AUT-3747)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('an undo rejected as stale shows who has the order now and sends nothing else', async () => {
    mocks.mutateAsync.mockResolvedValueOnce({}).mockRejectedValueOnce({
      status: 409,
      data: { code: 'WORKSHOP_BOARD_ASSIGNMENT_CHANGED', orderNumber: 'WO-1', assignee: 'Lukas Hofer' },
    })
    const { result } = setup('mechanic')
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))

    act(() => lastToast().action?.onClick())
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('WO-1 wurde inzwischen Lukas Hofer zugewiesen.'))
    expect(mocks.success).toHaveBeenCalledTimes(1)
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2)
  })
})

describe('scheduled bay removal confirmation (AUT-2512)', () => {
  const scheduled = { ...order, status: 'SCHEDULED', scheduledStartAt: '2026-12-16T09:00:00.000Z' } as unknown as BoardOrder

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.mutateAsync.mockResolvedValue({})
  })

  it('asks first, sends nothing on cancel, and PATCHes bayId null on confirm', async () => {
    const { result } = setup('bay', [scheduled])
    act(() => result.current.assign('o1', null, 'bay'))
    expect(result.current.bayRemovalOrderNumber).toBe('WO-1')
    expect(mocks.mutateAsync).not.toHaveBeenCalled()

    act(() => result.current.cancelBayRemoval())
    expect(result.current.bayRemovalOrderNumber).toBeNull()
    expect(mocks.mutateAsync).not.toHaveBeenCalled()

    act(() => result.current.assign('o1', null, 'bay'))
    act(() => result.current.confirmBayRemoval())
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledWith({ orderId: 'o1', bayId: null, expectedBayId: 'bay-a' }))
  })

  it('does not ask for an intake order', async () => {
    const { result } = setup('bay', [{ ...order, status: 'INTAKE' } as unknown as BoardOrder])
    act(() => result.current.assign('o1', null, 'bay'))
    expect(result.current.bayRemovalOrderNumber).toBeNull()
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledWith({ orderId: 'o1', bayId: null, expectedBayId: 'bay-a' }))
  })
})

describe('useWorkshopBoardAssignment booked-later hint (AUT-3749)', () => {
  beforeEach(() => vi.clearAllMocks())

  const toBayB = { kind: 'bay' as const, id: 'bay-b', label: 'Bühne 2' }

  it('says from when the assigned bay is booked (Vienna time)', async () => {
    mocks.mutateAsync.mockResolvedValue({ bayNextBookedAt: '2026-12-18T13:00:00.000Z' })
    const { result } = setup('bay')
    act(() => result.current.assign('o1', toBayB))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(lastToast().message).toBe('WO-1 → Bühne 2')
    expect(mocks.success.mock.calls[0][1]).toMatchObject({ description: 'Bühne 2 ist ab 14:00 vergeben' })
  })

  it('stays silent when nothing is booked later', async () => {
    mocks.mutateAsync.mockResolvedValue({ bayNextBookedAt: null })
    const { result } = setup('bay')
    act(() => result.current.assign('o1', toBayB))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect((mocks.success.mock.calls[0][1] as { description?: string }).description).toBeUndefined()
  })
})

describe('useWorkshopBoardAssignment absence warning (AUT-3752)', () => {
  const onLeave = new Map([
    ['mech-b', { presenceStatus: 'ON_LEAVE' as const, presentSince: null, leaveUntil: '2026-12-23' }],
  ])
  const scheduledOn = (scheduledStartAt: string) => ({ ...order, scheduledStartAt }) as unknown as BoardOrder
  const setupAbsent = (orders: BoardOrder[] = [order]) =>
    renderHook(() => useWorkshopBoardAssignment('mechanic', { orders, mechanicNameById, presenceByMechanicId: onLeave }))

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.mutateAsync.mockResolvedValue({})
  })

  it('the warning carries Rückgängig, which PATCHes the previous mechanic', async () => {
    const { result } = setupAbsent()
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(mocks.warning).toHaveBeenCalledTimes(1))
    const [message, options] = mocks.warning.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }]
    expect(message).toContain('Ben B')
    expect(options.action.label).toBe('Rückgängig')
    expect(mocks.success).not.toHaveBeenCalled()

    act(() => options.action.onClick())
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(2))
    expect(mocks.mutateAsync).toHaveBeenLastCalledWith({ orderId: 'o1', mechanicId: 'mech-a', expectedMechanicId: 'mech-b' })
  })

  it('a confirmed handover keeps the warning without Rückgängig', async () => {
    const { result } = setupAbsent([startedOrder])
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(result.current.handoverRequest).not.toBeNull())
    act(() => result.current.confirmHandover('ALL'))
    await waitFor(() => expect(mocks.warning).toHaveBeenCalledTimes(1))
    expect(mocks.warning.mock.calls[0]).toHaveLength(1)
  })

  it('an appointment after the return brings no warning, only the move toast', async () => {
    const { result } = setupAbsent([scheduledOn('2026-12-24T08:00:00.000Z')])
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(lastToast().message).toBe('WO-1 → Ben B')
    expect(mocks.warning).not.toHaveBeenCalled()
  })

  it('an appointment on the last leave day still warns', async () => {
    const { result } = setupAbsent([scheduledOn('2026-12-23T08:00:00.000Z')])
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(mocks.warning).toHaveBeenCalledTimes(1))
  })
})

describe('useWorkshopBoardAssignment mechanic double booking (AUT-3754)', () => {
  beforeEach(() => vi.clearAllMocks())

  const overlap = { orderNumber: 'WO-2026-0076', startAt: '2031-03-03T08:00:00.000Z', endAt: '2031-03-03T14:00:00.000Z' }
  const hint = 'Überschneidet sich mit WO-2026-0076 (03.03. 09:00–15:00 Uhr)'

  it('names the other order and time, keeps the assignment and offers Rückgängig', async () => {
    mocks.mutateAsync.mockResolvedValue({ mechanicOverlaps: [overlap] })
    const { result } = setup('mechanic')
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(lastToast().message).toBe('WO-1 → Ben B')
    expect(mocks.success.mock.calls[0][1]).toMatchObject({ description: hint })
    expect(lastToast().action?.label).toBe('Rückgängig')
    expect(mocks.error).not.toHaveBeenCalled()

    act(() => lastToast().action?.onClick())
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(2))
    expect(mocks.mutateAsync).toHaveBeenLastCalledWith({ orderId: 'o1', mechanicId: 'mech-a', expectedMechanicId: 'mech-b' })
  })

  it('shows no hint when nothing overlaps', async () => {
    mocks.mutateAsync.mockResolvedValue({ mechanicOverlaps: [] })
    const { result } = setup('mechanic')
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect((mocks.success.mock.calls[0][1] as { description?: string }).description).toBeUndefined()
  })

  it('puts the hint on the absence warning, which keeps Rückgängig', async () => {
    mocks.mutateAsync.mockResolvedValue({ mechanicOverlaps: [overlap] })
    const presenceByMechanicId = new Map([['mech-b', { presenceStatus: 'ON_LEAVE' as const, presentSince: null, leaveUntil: null }]])
    const { result } = renderHook(() =>
      useWorkshopBoardAssignment('mechanic', { orders: [order], mechanicNameById, presenceByMechanicId }),
    )
    act(() => result.current.assign('o1', toMechanicB))
    await waitFor(() => expect(mocks.warning).toHaveBeenCalledTimes(1))
    const [message, options] = mocks.warning.mock.calls[0] as [string, { description: string; action: { label: string } }]
    expect(message).toContain('Ben B')
    expect(options.description).toBe(hint)
    expect(options.action.label).toBe('Rückgängig')
    expect(mocks.success).not.toHaveBeenCalled()
  })
})
